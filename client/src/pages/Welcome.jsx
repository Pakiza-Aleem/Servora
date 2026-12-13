import { useState } from 'react';
import { ArrowRight, KeyRound, Sparkles, UserPlus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { errMsg } from '../api.js';
import { Alert } from '../components/ui.jsx';
import '../styles/auth.css';

export default function Welcome({ onContinue = () => {} }) {
  const { user, demoLogin } = useAuth();
  const navigate = useNavigate();
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState('');
  const exploreDemo = async () => {
    setDemoBusy(true);
    setDemoError('');
    try {
      await demoLogin();
      onContinue();
      navigate('/app');
    } catch (error) {
      setDemoError(errMsg(error));
      setDemoBusy(false);
    }
  };
  return (
    <main className="auth-page auth-page--welcome auth-page--welcome-home">
      <section className="welcome-visual">
        <span className="brand__word auth-hero__brand">SERVORA</span>
        <div className="welcome-visual__content">
          <p className="welcome-eyebrow">Restaurant management platform</p>
          <h1 className="serif">Run service with confidence.</h1>
          <p>Bring orders, tables, menu, inventory, and sales together in one clear workspace.</p>
        </div>
        <p className="welcome-visual__footer">Made for gracious service.</p>
      </section>
      <section className="welcome-panel">
        <div className="welcome-panel__content">
          <p className="welcome-eyebrow">Get started</p>
          <h2 className="welcome-start__title">Welcome to Servora</h2>
          <p className="welcome-start__copy">Access your restaurant workspace or explore the sample demo.</p>
          <div className="welcome-actions">
            <Link className="welcome-action welcome-action--primary" to={user ? '/app' : '/login'} onClick={onContinue}>
              <KeyRound size={19} />
              <span><strong>{user ? 'Open your workspace' : 'Log in'}</strong><small>{user ? 'Already signed in' : 'Access your restaurant'}</small></span>
              <ArrowRight className="welcome-action__arrow" size={18} />
            </Link>
            <Link className="welcome-action" to="/signup" onClick={onContinue}>
              <UserPlus size={19} />
              <span><strong>Join your team</strong><small>Ask your owner to create an account</small></span>
              <ArrowRight className="welcome-action__arrow" size={18} />
            </Link>
          </div>
          <section className="welcome-demo">
            <div className="welcome-demo__copy">
              <p className="welcome-eyebrow">Personal project</p>
              <strong>Explore Servora POS</strong>
              <p>This is my personal restaurant POS project. Use the demo to explore its POS and other features with sample data. It’s read-only, so you can’t change the original data; checkout is simulated.</p>
            </div>
            <button className="welcome-action welcome-action--demo" type="button" disabled={demoBusy} onClick={exploreDemo}>
              <Sparkles size={19} />
              <span><strong>{demoBusy ? 'Opening demo…' : 'Explore the POS demo'}</strong><small>Sample data · read-only</small></span>
              <ArrowRight className="welcome-action__arrow" size={18} />
            </button>
            <Alert error={demoError} />
          </section>
        </div>
      </section>
    </main>
  );
}

export function SignupInfo() {
  return (
    <main className="auth-page auth-page--welcome">
      <section className="welcome-panel signup-panel">
        <Link className="brand__word auth-hero__brand welcome-brand-link" to="/">SERVORA</Link>
        <div className="signup-info">
          <span className="signup-info__icon"><UserPlus size={22} /></span>
          <p className="welcome-eyebrow">Join your team</p>
          <h1 className="serif">Your owner will<br />get you started.</h1>
          <p className="welcome-copy">
            Your restaurant owner creates your account and assigns your role. Ask them for your login details to get started.
          </p>
          <Link className="welcome-action welcome-action--primary" to="/login">
            <KeyRound size={19} />
            <span><strong>Go to log in</strong><small>Already have your credentials?</small></span>
            <ArrowRight className="welcome-action__arrow" size={18} />
          </Link>
          <Link className="signup-back" to="/">Back to welcome</Link>
        </div>
        <p className="welcome-footer">Made for gracious service.</p>
      </section>
    </main>
  );
}
