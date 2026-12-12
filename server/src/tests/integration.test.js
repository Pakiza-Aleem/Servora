// Needs mongodb-memory-server (downloads a MongoDB binary on first run).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
process.env.JWT_SECRET = 'test-secret';
const originalDemoUserId = process.env.DEMO_USER_ID;
const M = await import('../models.js');
const svc = await import('../services/orderService.js');
const { buildBusinessSnapshot } = await import('../services/aiBusinessDataService.js');
const { app } = await import('../app.js');
let mongod, server, base; const u = {}; let item, flour, regularOwner;
before(async () => {
  mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); await M.Order.init();
  const rest = await M.Restaurant.create({ name: 'T', taxRate: 10 });
  flour = await M.InventoryItem.create({ restaurant: rest._id, name: 'Flour', unit: 'kg', quantity: 10, minStock: 1 });
  const cat = await M.MenuCategory.create({ restaurant: rest._id, name: 'Mains' });
  item = await M.MenuItem.create({ restaurant: rest._id, name: 'Pizza', price: 1000, category: cat._id, recipe: [{ ingredient: flour._id, qty: 0.5 }] });
  const hash = await bcrypt.hash('pw123456', 4);
  for (const role of ['owner', 'manager', 'cashier', 'kitchen']) u[role] = await M.User.create({ restaurant: rest._id, name: role, role, email: `${role}@t.io`, passwordHash: hash });
  const regularRestaurant = await M.Restaurant.create({ name: 'Regular tenant' });
  regularOwner = await M.User.create({ restaurant: regularRestaurant._id, name: 'Regular owner', role: 'owner', email: 'regular@t.io', passwordHash: hash });
  process.env.DEMO_USER_ID = String(u.owner._id);
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (originalDemoUserId === undefined) delete process.env.DEMO_USER_ID;
  else process.env.DEMO_USER_ID = originalDemoUserId;
  server?.close(); await mongoose.disconnect(); await mongod?.stop();
});
const body = (key) => ({ type: 'takeaway', items: [{ menuItem: String(item._id), qty: 2 }], idempotencyKey: key });
test('duplicate checkout creates one order and deducts stock once; totals are server-side', async () => {
  const [a, b] = await Promise.all([svc.createOrder(u.cashier, body('dup-key-0001')), svc.createOrder(u.cashier, body('dup-key-0001'))]);
  assert.equal(String(a._id), String(b._id));
  assert.equal(a.total, 2200);
  assert.equal((await M.InventoryItem.findById(flour._id)).quantity, 9);
  assert.equal(await M.Order.countDocuments({ idempotencyKey: 'dup-key-0001' }), 1);
});
test('refund validation and permissions', async () => {
  const o = await svc.createOrder(u.cashier, body('refund-key-01'));
  await svc.addPayment(u.cashier, o._id, { method: 'cash', received: 3000 });
  await assert.rejects(svc.refund(u.cashier, o._id, { amount: 10, reason: 'x' }), { status: 403 });
  await assert.rejects(svc.refund(u.manager, o._id, { amount: 99999, reason: 'x' }), { status: 400 });
  const r = await svc.refund(u.manager, o._id, { amount: 200, reason: 'cold food' });
  assert.equal(r.paymentStatus, 'partially_refunded');
});
test('invalid state transition is rejected; cancel restores stock', async () => {
  const o = await svc.createOrder(u.cashier, body('state-key-001'));
  await assert.rejects(svc.setStatus(u.manager, o._id, 'completed'), { status: 409 });
  const before = (await M.InventoryItem.findById(flour._id)).quantity;
  await svc.cancelOrder(u.manager, o._id, 'test');
  assert.equal((await M.InventoryItem.findById(flour._id)).quantity, before + 1);
});
test('role-based access over HTTP', async () => {
  const login = async (email) => (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'pw123456' }) })).headers.get('set-cookie').split(';')[0];
  const get = (cookie) => fetch(`${base}/api/dashboard/summary`, { headers: { cookie } });
  assert.equal((await get(await login('cashier@t.io'))).status, 403);
  assert.equal((await get(await login('owner@t.io'))).status, 200);
});
test('public demo is read-only and checkout previews do not persist data', async () => {
  const login = async (path, body = {}) => {
    const response = await fetch(`${base}/api/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const cookie = await login('demo');
  const get = (path) => fetch(`${base}/api${path}`, { headers: { cookie } });
  const post = (path, body) => fetch(`${base}/api${path}`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const patch = (path, body) => fetch(`${base}/api${path}`, {
    method: 'PATCH',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  const reportOrder = await svc.createOrder(u.cashier, body('demo-report-sample'));
  await svc.addPayment(u.cashier, reportOrder._id, { method: 'cash', received: reportOrder.total });
  const me = await (await get('/auth/me')).json();
  assert.equal(me.isDemo, true);
  for (const path of [
    '/dashboard/summary', '/menu?all=1', '/tables', '/orders', '/orders/active',
    '/inventory', '/customers', '/users', '/branches', '/notifications', '/reports/summary',
  ]) {
    assert.equal((await get(path)).status, 200, `expected demo GET ${path} to succeed`);
  }
  const overview = await (await get('/dashboard/summary?range=demo')).json();
  const reports = await (await get('/reports/summary?range=demo')).json();
  assert.ok(overview.paidOrders > 0);
  assert.ok(overview.sales.length > 0);
  assert.ok(reports.orders > 0);
  assert.ok(reports.sales.length > 0);
  assert.equal((await post('/orders', body('demo-write-denied'))).status, 403);
  assert.equal((await post(`/inventory/${flour._id}/stock-movements`, { type: 'receive', qty: 5, reason: 'demo' })).status, 403);
  assert.equal((await patch('/settings', { name: 'Changed by demo' })).status, 403);
  assert.equal((await post('/users', { name: 'Demo', email: 'demo@t.io', password: 'password123', role: 'cashier' })).status, 403);
  assert.equal((await post('/ai/assistant', { question: 'Sales?' })).status, 403);

  const before = {
    orders: await M.Order.countDocuments({ restaurant: u.owner.restaurant }),
    quantity: (await M.InventoryItem.findById(flour._id)).quantity,
    counter: (await M.Restaurant.findById(u.owner.restaurant)).orderCounter,
  };
  const preview = await post('/demo/checkout', body('demo-preview-001'));
  assert.equal(preview.status, 200);
  const receipt = await preview.json();
  assert.equal(receipt.simulated, true);
  assert.equal(receipt.total, 2200);
  assert.equal(await M.Order.countDocuments({ restaurant: u.owner.restaurant }), before.orders);
  assert.equal((await M.InventoryItem.findById(flour._id)).quantity, before.quantity);
  assert.equal((await M.Restaurant.findById(u.owner.restaurant)).orderCounter, before.counter);

  const regularCookie = await (async () => {
    const response = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@t.io', password: 'pw123456' }),
    });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  })();
  const ownerMe = await (await fetch(`${base}/api/auth/me`, { headers: { cookie: regularCookie } })).json();
  assert.equal(ownerMe.isDemo, true);
  assert.equal((await fetch(`${base}/api/demo/checkout`, { method: 'POST', headers: { cookie: regularCookie, 'content-type': 'application/json' }, body: JSON.stringify(body('not-demo-preview')) })).status, 200);

  const standardLogin = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: regularOwner.email, password: 'pw123456' }),
  });
  assert.equal(standardLogin.status, 200);
  const standardCookie = standardLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await fetch(`${base}/api/auth/me`, { headers: { cookie: standardCookie } })).json()).isDemo, false);
  assert.equal((await fetch(`${base}/api/tables`, {
    method: 'POST',
    headers: { cookie: standardCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ number: 1, seats: 4 }),
  })).status, 201);
});
test('AI business snapshot summarizes sales and stock from MongoDB', async () => {
  const restaurant = await M.Restaurant.create({ name: 'AI Snapshot', taxRate: 0 });
  const ingredient = await M.InventoryItem.create({
    restaurant: restaurant._id,
    name: 'AI Test Rice',
    unit: 'kg',
    quantity: 1,
    minStock: 1,
  });
  const menuItem = await M.MenuItem.create({
    restaurant: restaurant._id,
    name: 'AI Test Soup',
    price: 100,
    recipe: [{ ingredient: ingredient._id, qty: 1 }],
  });
  const testUser = { ...u.cashier.toObject(), restaurant: restaurant._id };
  const order = await svc.createOrder(testUser, {
    type: 'takeaway',
    items: [{ menuItem: String(menuItem._id), qty: 2 }],
    idempotencyKey: 'ai-snapshot-order-01',
  });
  await svc.addPayment(testUser, order._id, { method: 'cash', received: 200 });

  const snapshot = await buildBusinessSnapshot(restaurant._id);
  assert.equal(snapshot.currency, 'PKR');
  assert.equal(snapshot.sales.thisWeekToDate.paidOrders, 1);
  assert.equal(snapshot.sales.thisWeekToDate.grossRevenue, 200);
  assert.equal(snapshot.sales.thisWeekToDate.netSales, 200);
  assert.deepEqual(snapshot.bestSellingItems[0], {
    name: 'AI Test Soup',
    unitsSold: 2,
    grossRevenue: 200,
  });
  assert.deepEqual(snapshot.inventory.lowStockItems[0], {
    name: 'AI Test Rice',
    unit: 'kg',
    quantity: -1,
    minStock: 1,
  });
  assert.equal(snapshot.inventory.topIngredientUsageLast30Days[0].quantityUsed, 2);
  assert.equal(snapshot.dataAvailability.explicitFoodWasteTracking, false);
  assert.equal(JSON.stringify(snapshot).includes('email'), false);
});
test('AI endpoint requires authentication, owner or manager role, and a valid question', async () => {
  const login = async (email) => (await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'pw123456' }),
  })).headers.get('set-cookie').split(';')[0];
  const post = (cookie, body) => fetch(`${base}/api/ai/assistant`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

  assert.equal((await post(null, { question: 'Sales this week?' })).status, 401);
  assert.equal((await post(await login('cashier@t.io'), { question: 'Sales this week?' })).status, 403);
  assert.equal((await post(await login('owner@t.io'), { question: '  ' })).status, 400);

  const originalKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const response = await post(await login('owner@t.io'), { question: 'Sales this week?' });
    assert.equal(response.status, 503);
  } finally {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  }
});
