import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthArtPanel from '../components/AuthArtPanel';
import { useAuth } from '../hooks/AuthContext';

/**
 * Screen 2: Member Signup connected to POST /api/auth/signup.
 */
function SignupPage() {
  const { isAuthenticated, signup } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [terms, setTerms] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/dashboard', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const validate = () => {
    const errs = {};
    if (!name.trim() || name.trim().length < 2) {
      errs.name = 'Use at least 2 characters.';
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errs.email = 'Enter a valid email address.';
    }
    if (!password || password.length < 8) {
      errs.password = 'Use at least 8 characters.';
    }
    if (confirm !== password) {
      errs.confirm = 'Passwords do not match.';
    }
    if (!terms) {
      errs.terms = 'Please accept to continue.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError('');
    if (!validate() || submitting) return;

    setSubmitting(true);
    try {
      await signup({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || null,
        password,
      });
      navigate('/login?registered=1', { replace: true });
    } catch (err) {
      setSubmitError(err.message || 'Could not create account.');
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
            <p className="eye">NEW MEMBER</p>
            <h1>Create account.</h1>
            <p className="sub">Tell Genie who’s hungry.</p>
          </div>

          {submitError && (
            <p className="err" role="alert">
              {submitError}
            </p>
          )}

          <label className="fld">
            Full name
            <input
              name="name"
              placeholder="Your name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(fieldErrors.name)}
              required
            />
            {fieldErrors.name && (
              <p className="err" role="alert">
                {fieldErrors.name}
              </p>
            )}
          </label>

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
            Phone (optional)
            <input
              type="tel"
              name="phone"
              placeholder="e.g. 9876543210"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>

          <label className="fld">
            Password
            <span className="pw">
              <input
                type={showPw ? 'text' : 'password'}
                name="password"
                autoComplete="new-password"
                placeholder="Minimum 8 characters"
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

          <label className="fld">
            Confirm password
            <span className="pw">
              <input
                type={showConfirm ? 'text' : 'password'}
                name="confirm"
                autoComplete="new-password"
                placeholder="Repeat your password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                aria-invalid={Boolean(fieldErrors.confirm)}
                required
              />
              <button
                type="button"
                className="link"
                aria-pressed={showConfirm}
                onClick={() => setShowConfirm((p) => !p)}
              >
                {showConfirm ? 'Hide' : 'Show'}
              </button>
            </span>
            {fieldErrors.confirm && (
              <p className="err" role="alert">
                {fieldErrors.confirm}
              </p>
            )}
          </label>

          <label className="fld chk">
            <span>
              <input
                type="checkbox"
                name="terms"
                checked={terms}
                onChange={(e) => setTerms(e.target.checked)}
              />{' '}
              I accept the Twiggy Genie Terms of Service
            </span>
            {fieldErrors.terms && (
              <p className="err" role="alert">
                {fieldErrors.terms}
              </p>
            )}
          </label>

          <button className="btn p big" type="submit" disabled={submitting}>
            {submitting ? 'Creating account…' : 'Create account →'}
          </button>

          <p className="sub">
            Already a member?{' '}
            <Link className="link" to="/login">
              Sign in
            </Link>
          </p>
        </form>

        <p className="fine">
          Your password is hashed securely on the server and never stored locally.
        </p>
      </main>

      <AuthArtPanel />
    </div>
  );
}

export default SignupPage;
