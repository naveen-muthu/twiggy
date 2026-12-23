import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import RestaurantCard from '../components/RestaurantCard';
import { EmptyPanel, ErrorBanner, LoadingPanel } from '../components/StatusMessage';
import { useProfile } from '../hooks/ProfileContext';
import AppLayout from '../layouts/AppLayout';
import { searchRestaurants } from '../services/restaurantService';

const CITIES = ['All', 'Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
const CUISINES = [
  'All',
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Street Food',
  'Healthy',
  'Desserts',
  'Seafood',
];

/**
 * Screen 4: Restaurant Search connected to GET /api/restaurants.
 */
function RestaurantsPage() {
  const { profile } = useProfile();
  const [searchParams] = useSearchParams();

  const [city, setCity] = useState(() => searchParams.get('city') || '');
  const [cuisine, setCuisine] = useState(() => searchParams.get('cuisine') || 'All');
  const [query, setQuery] = useState(() => searchParams.get('q') || '');
  const [vegOnly, setVegOnly] = useState(false);
  const [openNow, setOpenNow] = useState(false);
  const [minRating, setMinRating] = useState('');
  const [maxPriceBand, setMaxPriceBand] = useState('');
  const [maxEta, setMaxEta] = useState('');

  const [restaurants, setRestaurants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Initialize city from user profile once if not set in URL
  useEffect(() => {
    if (!city && profile?.city) {
      setCity(profile.city);
    } else if (!city) {
      setCity('All');
    }
  }, [city, profile?.city]);

  const loadRestaurants = useCallback(async () => {
    if (!city) return;
    setLoading(true);
    setError('');
    try {
      const data = await searchRestaurants({
        ...(city !== 'All' ? { city } : {}),
        ...(cuisine !== 'All' ? { cuisine } : {}),
        ...(query.trim() ? { q: query.trim() } : {}),
        ...(vegOnly ? { veg_only: true } : {}),
        ...(openNow ? { open_now: true } : {}),
        ...(minRating ? { min_rating: minRating } : {}),
        ...(maxPriceBand ? { max_price_band: maxPriceBand } : {}),
        ...(maxEta ? { max_eta_minutes: maxEta } : {}),
      });
      setRestaurants(data.restaurants || []);
    } catch (err) {
      setError(err.message || 'Failed to load restaurants.');
    } finally {
      setLoading(false);
    }
  }, [city, cuisine, query, vegOnly, openNow, minRating, maxPriceBand, maxEta]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadRestaurants();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadRestaurants]);

  return (
    <AppLayout activeNav="restaurants" title="Restaurants" pageIndex="04">
      <div className="intro">
        <p className="eye">DISCOVER</p>
        <h1>Restaurant search</h1>
        <p>Live kitchens from the Twiggy Genie database across six Indian cities.</p>
      </div>

      <div className="pan stack" style={{ gap: '12px' }}>
        <div className="row">
          <div className="chips" role="group" aria-label="City filter">
            {CITIES.map((c) => (
              <button
                key={c}
                type="button"
                className="chip"
                aria-pressed={city === c}
                onClick={() => setCity(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <label className="search">
            <input
              type="search"
              placeholder="Search restaurants or cuisine"
              aria-label="Search restaurants"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>

        <div className="chips" role="group" aria-label="Cuisine filter">
          {CUISINES.map((c) => (
            <button
              key={c}
              type="button"
              className="chip"
              aria-pressed={cuisine === c}
              onClick={() => setCuisine(c)}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="row">
          <div className="chips">
            <button
              type="button"
              className="chip"
              aria-pressed={vegOnly}
              onClick={() => setVegOnly((v) => !v)}
            >
              Vegetarian available
            </button>
            <button
              type="button"
              className="chip"
              aria-pressed={openNow}
              onClick={() => setOpenNow((v) => !v)}
            >
              Open right now
            </button>
          </div>

          <div className="chips">
            <label className="fld" style={{ width: '130px' }}>
              <select
                aria-label="Minimum rating"
                value={minRating}
                onChange={(e) => setMinRating(e.target.value)}
              >
                <option value="">Any rating</option>
                <option value="4.5">★ 4.5+</option>
                <option value="4.0">★ 4.0+</option>
                <option value="3.5">★ 3.5+</option>
              </select>
            </label>
            <label className="fld" style={{ width: '140px' }}>
              <select
                aria-label="Price band"
                value={maxPriceBand}
                onChange={(e) => setMaxPriceBand(e.target.value)}
              >
                <option value="">Any price</option>
                <option value="1">₹ Budget (1)</option>
                <option value="2">₹₹ Moderate (≤2)</option>
                <option value="3">₹₹₹ Premium (≤3)</option>
              </select>
            </label>
            <label className="fld" style={{ width: '140px' }}>
              <select
                aria-label="Maximum delivery ETA"
                value={maxEta}
                onChange={(e) => setMaxEta(e.target.value)}
              >
                <option value="">Any ETA</option>
                <option value="30">≤ 30 min</option>
                <option value="45">≤ 45 min</option>
                <option value="60">≤ 60 min</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      <ErrorBanner message={error} onRetry={loadRestaurants} />

      {loading ? (
        <LoadingPanel title="Searching restaurants…" />
      ) : restaurants.length === 0 ? (
        <EmptyPanel
          title="No matching restaurants"
          message="Try clearing a filter or choosing another city."
          action={
            <button
              type="button"
              className="btn p sm"
              onClick={() => {
                setCity('All');
                setCuisine('All');
                setQuery('');
                setVegOnly(false);
                setOpenNow(false);
                setMinRating('');
                setMaxPriceBand('');
                setMaxEta('');
              }}
            >
              Reset filters
            </button>
          }
        />
      ) : (
        <div className="grid3" aria-live="polite">
          {restaurants.map((r) => (
            <RestaurantCard key={r.id} restaurant={r} />
          ))}
        </div>
      )}
    </AppLayout>
  );
}

export default RestaurantsPage;
