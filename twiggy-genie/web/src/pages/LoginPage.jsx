import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import AuthArtPanel from '../components/AuthArtPanel';
import { useAuth } from '../hooks/AuthContext';

/**
 * Screen 1: Member Login connected to POST /api/auth/login.
 */
function LoginPage() {
  const { isAuthenticated, login, sessionMessage, clearSessionMessage } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const justRegistered = searchParams.get('registered') === '1';
  const redirectTarget = location.state?.from || '/dashboard';

  useEffect(() => {
    if (isAuthenticated) {
      navigate(redirectTarget, { replace: true });
    }
  }, [isAuthenticated, navigate, redirectTarget]);

  const validate = () => {
    const errs = {};
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errs.email = 'Enter a valid email address.';
    }
    if (!password || password.length < 8) {
      errs.password = 'Use at least 8 characters.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError('');
    clearSessionMessage();
    if (!validate() || submitting) return;

    setSubmitting(true);
    try {
      await login({ email: email.trim(), password, remember });
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setSubmitError(err.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth">
      <main className="auth-form">
        <Link className="logo" to="/login">
          <img className="logo-img" src="/logo.svg" alt="Twiggy Genie logo" width="42" height="42" />
          <span>
            <b>Twiggy Genie</b>
            <small>AI FOOD ASSISTANT</small>
          </span>
        </Link>

        <form className="stack" noValidate onSubmit={handleSubmit}>
          <div>
            <p className="eye">MEMBER ACCESS</p>
            <h1>Welcome back.</h1>
            <p className="sub">Sign in to pick up where you left off.</p>
          </div>

          {justRegistered && (
            <p className="note" role="status">
              Account created. You can sign in now.
            </p>
          )}
          {sessionMessage && (
            <p className="note" role="alert">
              {sessionMessage}
            </p>
          )}
          {submitError && (
            <p className="err" role="alert">
              {submitError}
            </p>
          )}

          <label className="fld">
            Email address
            <input
              type="email"
              name="email"
              placeholder="you@example.com"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(fieldErrors.email)}
              required
            />
            {fieldErrors.email && (
              <p className="err" role="alert">
                {fieldErrors.email}
              </p>
            )}
          </label>

          <label className="fld">
            Password
            <span className="pw">
              <input
                type={showPw ? 'text' : 'password'}
                name="password"
                placeholder="Your password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
                required
              />
              <button
                type="button"
                className="link"
                aria-pressed={showPw}
                onClick={() => setShowPw((p) => !p)}
              >
                {showPw ? 'Hide' : 'Show'}
              </button>
            </span>
            {fieldErrors.password && (
              <p className="err" role="alert">
                {fieldErrors.password}
              </p>
            )}
          </label>

          <div className="row">
            <label className="chk">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />{' '}
              Remember me
            </label>
          </div>

          <button className="btn p big" type="submit" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in →'}
          </button>

          <p className="sub">
            New to Twiggy Genie?{' '}
            <Link className="link" to="/signup">
              Create an account
            </Link>
          </p>
        </form>

        <p className="fine">
          Secured with bearer-token authentication. Passwords are never stored in browser storage.
        </p>
      </main>

      <AuthArtPanel />
    </div>
  );
}

export default LoginPage;
