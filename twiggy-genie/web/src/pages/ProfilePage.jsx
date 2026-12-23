import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorBanner, LoadingPanel } from '../components/StatusMessage';
import { useAuth } from '../hooks/AuthContext';
import { useProfile } from '../hooks/ProfileContext';
import AppLayout from '../layouts/AppLayout';
import { HEALTH_CONDITION_OPTIONS } from '../services/healthAdvisories';

const DIET_OPTIONS = [
  ['veg', 'Vegetarian (veg)'],
  ['jain', 'Jain'],
  ['eggetarian', 'Eggetarian'],
  ['nonveg', 'Non-vegetarian (nonveg)'],
];

const ALLERGEN_OPTIONS = [
  ['gluten', 'Gluten'],
  ['dairy', 'Dairy'],
  ['tree_nut', 'Tree Nut'],
  ['peanut', 'Peanut'],
  ['shellfish', 'Shellfish'],
  ['egg', 'Egg'],
  ['soy', 'Soy'],
];

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];

const NOTIFY_ITEMS = [
  ['notify_orders', 'Order updates', 'Delivery and status alerts'],
  ['notify_recs', 'Recommendations', 'Personalised meal ideas'],
  ['notify_offers', 'Offers and promotions', 'Occasional deals'],
];

/**
 * Screen 9: Profile & Settings connected to GET /api/profile and PUT /api/profile.
 */
function ProfilePage() {
  const { user, logout } = useAuth();
  const { profile, loading, saveProfile } = useProfile();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [diet, setDiet] = useState('');
  const [allergens, setAllergens] = useState([]);
  const [healthTags, setHealthTags] = useState([]);
  const [city, setCity] = useState('');
  const [budget, setBudget] = useState('');
  const [defaultAddress, setDefaultAddress] = useState('');
  const [notify, setNotify] = useState({
    notify_orders: true,
    notify_recs: true,
    notify_offers: false,
  });

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (user) {
      setName(user.name || '');
      setPhone(user.phone || '');
    }
    if (profile) {
      setDiet(profile.diet || '');
      setAllergens(profile.allergens || []);
      setHealthTags(profile.extra_dietary_tags || []);
      setCity(profile.city || '');
      setBudget(profile.budget ? String(profile.budget) : '');
      setDefaultAddress(profile.default_address || '');
      setNotify({
        notify_orders: Boolean(profile.notify_orders),
        notify_recs: Boolean(profile.notify_recs),
        notify_offers: Boolean(profile.notify_offers),
      });
    }
  }, [user, profile]);

  const toggleAllergen = (code) => {
    setSavedNotice('');
    setAllergens((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code]
    );
  };

  const toggleHealthTag = (code) => {
    setSavedNotice('');
    setHealthTags((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSavedNotice('');

    if (!name.trim() || name.trim().length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (budget && (!Number.isFinite(Number(budget)) || Number(budget) <= 0)) {
      setError('Maximum per-dish budget must be a positive number.');
      return;
    }

    setSaving(true);
    try {
      await saveProfile({
        name: name.trim(),
        phone: phone.trim() || null,
        diet: diet || null,
        allergens,
        extra_dietary_tags: healthTags,
        city: city || null,
        budget: budget ? Number(budget) : null,
        default_address: defaultAddress.trim() || null,
        ...notify,
      });
      setSavedNotice('Profile saved to database.');
    } catch (err) {
      setError(err.message || 'Unable to save profile changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <AppLayout activeNav="profile" title="Profile & Settings" pageIndex="09">
      <div className="intro">
        <p className="eye">ACCOUNT</p>
        <h1>Profile &amp; settings</h1>
        <p>Genie and menu safety guards use these preferences on every request.</p>
      </div>

      <ErrorBanner message={error} />

      {loading && !profile ? (
        <LoadingPanel title="Loading profile…" />
      ) : (
        <form className="two pf" noValidate onSubmit={handleSubmit}>
          <div>
            <div className="pan stack">
              <h3>Personal information</h3>
              <div className="grid2">
                <label className="fld">
                  Full name
                  <input
                    name="name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label className="fld">
                  Email address
                  <input type="email" value={user?.email || ''} disabled />
                </label>
              </div>
              <div className="grid2">
                <label className="fld">
                  Phone (optional)
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </label>
                <label className="fld">
                  Preferred city
                  <select value={city} onChange={(e) => setCity(e.target.value)}>
                    <option value="">Select city…</option>
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="fld">
                Default delivery address
                <input
                  value={defaultAddress}
                  placeholder="House/flat, street, area"
                  onChange={(e) => setDefaultAddress(e.target.value)}
                />
              </label>
            </div>

            <div className="pan">
              <h3>Dietary preference</h3>
              <div className="chips" role="group" aria-label="Dietary preference">
                {DIET_OPTIONS.map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    className="chip"
                    aria-pressed={diet === code}
                    onClick={() => {
                      setSavedNotice('');
                      setDiet((prev) => (prev === code ? '' : code));
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pan">
              <h3>Allergens to avoid</h3>
              <div className="chips" role="group" aria-label="Allergens">
                {ALLERGEN_OPTIONS.map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    className="chip"
                    aria-pressed={allergens.includes(code)}
                    onClick={() => toggleAllergen(code)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pan">
              <h3>Health conditions &amp; food advisories</h3>
              <p className="sub">
                Genie and Dish Cards will warn you before ordering foods that conflict with your health profile.
              </p>
              <div className="chips" role="group" aria-label="Health conditions">
                {HEALTH_CONDITION_OPTIONS.map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    className="chip"
                    aria-pressed={healthTags.includes(code)}
                    onClick={() => toggleHealthTag(code)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pan stack">
              <h3>Budget</h3>
              <label className="fld">
                Maximum per dish (INR ₹, optional)
                <input
                  type="number"
                  min="1"
                  step="1"
                  placeholder="e.g. 350"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                />
              </label>
            </div>
          </div>

          <aside>
            <div className="pan">
              <h3>Notifications</h3>
              {NOTIFY_ITEMS.map(([key, title, desc]) => (
                <div key={key} className="setting">
                  <div>
                    <b>{title}</b>
                    <small>{desc}</small>
                  </div>
                  <button
                    type="button"
                    className="tg"
                    role="switch"
                    aria-checked={notify[key]}
                    aria-label={title}
                    onClick={() => setNotify((prev) => ({ ...prev, [key]: !prev[key] }))}
                  />
                </div>
              ))}
            </div>

            <div className="pan">
              <button className="btn p full" type="submit" disabled={saving}>
                {saving ? 'Saving…' : 'Save changes'}
              </button>
              {savedNotice && (
                <p className="note" style={{ marginTop: '12px', marginBottom: 0 }} role="status">
                  {savedNotice}
                </p>
              )}
              <button type="button" className="btn full" onClick={handleSignOut}>
                Sign out
              </button>
            </div>
          </aside>
        </form>
      )}
    </AppLayout>
  );
}

export default ProfilePage;
