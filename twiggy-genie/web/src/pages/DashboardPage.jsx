import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import DishCard from '../components/DishCard';
import RestaurantCard from '../components/RestaurantCard';
import { useAuth } from '../hooks/AuthContext';
import { useCart } from '../hooks/CartContext';
import { useChat } from '../hooks/ChatContext';
import { useProfile } from '../hooks/ProfileContext';
import AppLayout from '../layouts/AppLayout';
import { formatInr } from '../services/apiClient';
import {
  HERO_BANNER_SLIDES,
  IMAGE_POOLS,
  getCuisineImage,
} from '../services/dishImages';
import { getHealthLabels } from '../services/healthAdvisories';

const CATEGORY_STRIP = [
  { label: 'All', short: 'All' },
  { label: 'Biryani', short: 'BY' },
  { label: 'North Indian', short: 'NI' },
  { label: 'South Indian', short: 'SI' },
  { label: 'Healthy', short: 'HL' },
  { label: 'Desserts', short: 'DS' },
  { label: 'Chinese', short: 'CH' },
  { label: 'Street Food', short: 'SF' },
  { label: 'Seafood', short: 'SE' },
];

const SHOWCASE_GALLERY = [
  { img: IMAGE_POOLS.drinks?.[0], title: 'Mango Cooler', sub: 'Fresh Drinks' },
  { img: IMAGE_POOLS.biryani?.[1], title: 'Egg Biryani', sub: 'Royal Biryani' },
  { img: IMAGE_POOLS.drinks?.[1], title: 'Pistachio Lassi', sub: 'Fresh Drinks' },
  { img: IMAGE_POOLS.butter_chicken?.[1], title: 'Butter Chicken', sub: 'North Indian' },
  { img: IMAGE_POOLS.masala_dosa?.[0], title: 'Masala Dosa', sub: 'South Indian' },
  { img: IMAGE_POOLS.paneer_butter_masala?.[0], title: 'Paneer Masala', sub: 'Vegetarian' },
  { img: IMAGE_POOLS.gulab_jamun?.[0], title: 'Gulab Jamun', sub: 'Desserts' },
  { img: IMAGE_POOLS.pani_puri?.[0], title: 'Pani Puri', sub: 'Street Classics' },
].filter((item) => Boolean(item.img));

/**
 * Renders structured restaurants, dishes (with health/allergen warnings + +Add),
 * cart summaries, order previews, and live tracking links inside AI chat messages.
 */
function AgentVisualResults({ visuals, onQuickAdd, addingDishId }) {
  if (!Array.isArray(visuals) || visuals.length === 0) return null;

  // Deduplicate visual dishes and restaurants across tool calls within a single message
  const restaurantMap = new Map();
  const dishMap = new Map();
  let latestCart = null;
  let latestPreview = null;
  let latestOrder = null;

  for (const v of visuals) {
    if (v.kind === 'search_results') {
      for (const r of v.restaurants || []) restaurantMap.set(r.id, r);
      for (const d of v.dishes || []) dishMap.set(d.dish_id || d.id, d);
    } else if (v.kind === 'menu') {
      if (v.restaurant) restaurantMap.set(v.restaurant.id, v.restaurant);
      for (const d of v.dishes || []) dishMap.set(d.dish_id || d.id, d);
    } else if (v.kind === 'cart') {
      latestCart = v;
    } else if (v.kind === 'preview') {
      latestPreview = v;
    } else if (v.kind === 'order' && v.order) {
      latestOrder = v.order;
    }
  }

  const restaurants = Array.from(restaurantMap.values()).slice(0, 6);
  const dishes = Array.from(dishMap.values()).slice(0, 9);

  if (restaurants.length === 0 && dishes.length === 0 && !latestCart && !latestPreview && !latestOrder) {
    return null;
  }

  return (
    <div className="ai-visual-bundle">
      {dishes.length > 0 && (
        <div className="ai-visual-section">
          <p className="eye">MATCHING DISHES ({dishes.length})</p>
          <div className="grid3">
            {dishes.map((dish) => (
              <DishCard
                key={dish.dish_id || dish.id}
                dish={dish}
                restaurantClosed={dish.restaurant_open_now === false}
                onAdd={onQuickAdd}
                addingDishId={addingDishId}
              />
            ))}
          </div>
        </div>
      )}

      {restaurants.length > 0 && (
        <div className="ai-visual-section">
          <p className="eye">RESTAURANTS ({restaurants.length})</p>
          <div className="grid3">
            {restaurants.map((r) => (
              <RestaurantCard key={r.id} restaurant={r} />
            ))}
          </div>
        </div>
      )}

      {latestCart && latestCart.items?.length > 0 && (
        <div className="pan" style={{ marginBottom: 0 }}>
          <div className="row" style={{ marginBottom: '8px' }}>
            <div>
              <p className="eye">CART UPDATED</p>
              <b>{latestCart.restaurant?.name || 'Active Cart'}</b>
            </div>
            <Link className="btn p sm" to="/checkout">
              Review &amp; Checkout ({formatInr(latestCart.summary?.total_amount)}) →
            </Link>
          </div>
          {latestCart.health_warnings?.length > 0 && (
            <div className="note" style={{ marginBottom: '8px' }}>
              <b>⚠ Health Advisory on Cart Item:</b>{' '}
              {latestCart.health_warnings
                .map((hw) => `${hw.name}: ${hw.warnings.map((w) => w.reason).join(' ')}`)
                .join(' | ')}
            </div>
          )}
          <div className="sum">
            {latestCart.items.map((it) => (
              <div key={it.dish_id}>
                <span>
                  {it.quantity} × {it.name}
                </span>
                <span>{formatInr(it.line_total)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {latestPreview && (
        <div className="note" style={{ marginBottom: 0 }}>
          <div className="row">
            <span>
              <b>Order Preview Ready</b> · Total {formatInr(latestPreview.total_amount)} · Reply{' '}
              <b>“Yes, confirm order”</b> in chat to place it.
            </span>
            <Link className="btn sm w" to="/checkout">
              Open Checkout →
            </Link>
          </div>
        </div>
      )}

      {latestOrder && (
        <div className="note" style={{ background: '#E8F8EE', borderColor: 'rgba(22,128,60,0.25)', color: '#14532D', marginBottom: 0 }}>
          <div className="row">
            <span>
              <b>Order {latestOrder.order_code}</b> · {latestOrder.status} ·{' '}
              {latestOrder.restaurant?.name}
            </span>
            <Link className="btn p sm" to={`/tracking?order=${latestOrder.order_code}`}>
              Track Live Map →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Screen 3: Whole-Screen AI Genie Workspace.
 * Eliminates split top-input vs secondary small chat box: renders full-screen
 * visual AI responses with one unified bottom composer, live health guardrails, and cart shortcut.
 */
function DashboardPage() {
  const { user } = useAuth();
  const { profile } = useProfile();
  const { restaurant, summary, itemCount, addItem, clearCart } = useCart();
  const {
    conversationId,
    messages,
    isStreaming,
    activeToolLabel,
    lastOrder,
    error: chatError,
    sendMessage,
    startNewChat,
  } = useChat();

  const [prompt, setPrompt] = useState('');
  const [bannerIndex, setBannerIndex] = useState(0);
  const [addingDishId, setAddingDishId] = useState(null);
  const [quickCartNotice, setQuickCartNotice] = useState('');
  const [conflictDish, setConflictDish] = useState(null);
  const chatEndRef = useRef(null);

  const inConversation = messages.length > 0;
  const activeSlide = HERO_BANNER_SLIDES[bannerIndex] || HERO_BANNER_SLIDES[0];
  const healthLabels = getHealthLabels(profile?.extra_dietary_tags || []);

  useEffect(() => {
    if (messages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, isStreaming]);

  useEffect(() => {
    if (inConversation) return undefined;
    const timer = setInterval(() => {
      setBannerIndex((prev) => (prev + 1) % HERO_BANNER_SLIDES.length);
    }, 5500);
    return () => clearInterval(timer);
  }, [inConversation]);

  const hour = new Date().getHours();
  const greetingPrefix = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  const handleAsk = async (e) => {
    e.preventDefault();
    if (!prompt.trim() || isStreaming) return;
    const text = prompt;
    setPrompt('');
    await sendMessage(text);
  };

  const handleQuickAdd = async (dish) => {
    const dishId = dish.id || dish.dish_id;
    setQuickCartNotice('');
    setConflictDish(null);
    setAddingDishId(dishId);
    try {
      await addItem({ dishId, quantity: 1 });
      setQuickCartNotice(`Added "${dish.name}" to your cart.`);
    } catch (err) {
      if (err.code === 'CART_RESTAURANT_CONFLICT') {
        setConflictDish({ ...dish, id: dishId });
      }
      setQuickCartNotice(err.message || 'Could not add dish to cart.');
    } finally {
      setAddingDishId(null);
    }
  };

  const handleClearAndAdd = async () => {
    if (!conflictDish) return;
    const target = conflictDish;
    setConflictDish(null);
    setAddingDishId(target.id);
    try {
      await clearCart();
      await addItem({ dishId: target.id, quantity: 1 });
      setQuickCartNotice(`Switched cart and added "${target.name}".`);
    } catch (err) {
      setQuickCartNotice(err.message || 'Could not switch restaurant cart.');
    } finally {
      setAddingDishId(null);
    }
  };

  return (
    <AppLayout activeNav="dashboard" title="AI Dining Concierge">
      <div className="ai-workspace">
        {/* Unified Top Header + Live Health / Allergen / Cart Strip */}
        <div className="ai-topbar">
          <div>
            <p className="eye">TWIGGY GENIE · WHOLE-SCREEN AI CONCIERGE</p>
            <h1 style={{ fontSize: inConversation ? '22px' : undefined }}>
              {greetingPrefix}
              {user?.name ? `, ${user.name}` : ''}.
            </h1>
          </div>

          <div className="acts">
            <Link className="tag" to="/profile" title="Edit dietary & health preferences">
              {profile?.city || 'All cities'} · {profile?.diet || 'Any diet'}
              {profile?.allergens?.length ? ` · No ${profile.allergens.join(', ')}` : ''}
              {healthLabels.length > 0 ? ` · Health: ${healthLabels.join(', ')}` : ''}
            </Link>
            {itemCount > 0 && (
              <Link className="btn p sm" to="/checkout">
                Checkout · {itemCount} ({formatInr(summary.total_amount)})
              </Link>
            )}
            {conversationId && <span className="tag">Conv: {conversationId.slice(0, 8)}</span>}
            {inConversation && (
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  setQuickCartNotice('');
                  startNewChat();
                }}
                disabled={isStreaming}
              >
                + New chat
              </button>
            )}
          </div>
        </div>

        {/* Welcome Showcase (only shown before conversation begins so AI gets the full screen) */}
        {!inConversation && (
          <>
            <section className="feat">
              <div style={{ flex: 1, minWidth: 0 }}>
                <p className="eye">{activeSlide.kicker}</p>
                <h2>{activeSlide.title}</h2>
                <p>{activeSlide.subtitle}</p>
                <div className="hero-controls" aria-label="Banner slide controls">
                  <button
                    type="button"
                    className="hero-nav-btn"
                    aria-label="Previous banner"
                    onClick={() =>
                      setBannerIndex(
                        (prev) => (prev - 1 + HERO_BANNER_SLIDES.length) % HERO_BANNER_SLIDES.length
                      )
                    }
                  >
                    ‹
                  </button>
                  <div className="hero-dots">
                    {HERO_BANNER_SLIDES.map((s, idx) => (
                      <button
                        key={s.title}
                        type="button"
                        className={`hero-dot${idx === bannerIndex ? ' active' : ''}`}
                        aria-label={`Banner ${idx + 1}: ${s.title}`}
                        onClick={() => setBannerIndex(idx)}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="hero-nav-btn"
                    aria-label="Next banner"
                    onClick={() => setBannerIndex((prev) => (prev + 1) % HERO_BANNER_SLIDES.length)}
                  >
                    ›
                  </button>
                </div>
              </div>

              <div className="hero-collage" aria-hidden="true">
                {activeSlide.images.slice(0, 3).map((src, idx) => (
                  <img
                    key={src}
                    className={`hero-dish-photo${idx > 0 ? ' sm' : ''}`}
                    src={src}
                    alt=""
                  />
                ))}
              </div>
            </section>

            {/* Circular Cuisine Category Strip */}
            <div className="category-strip" aria-label="Browse by cuisine">
              {CATEGORY_STRIP.map((cat) => {
                const img =
                  cat.label === 'All'
                    ? IMAGE_POOLS.aloo_paratha?.[0]
                    : getCuisineImage(cat.label, `cat-${cat.label.length}`);
                const toUrl =
                  cat.label === 'All'
                    ? '/restaurants'
                    : `/restaurants?cuisine=${encodeURIComponent(cat.label)}`;
                return (
                  <Link key={cat.label} className="cat-item" to={toUrl}>
                    <span className="cat-ring">
                      {img ? (
                        <img src={img} alt={cat.label} />
                      ) : (
                        <span className="cat-ring-text">{cat.short}</span>
                      )}
                    </span>
                    <span className="cat-label">{cat.label}</span>
                  </Link>
                );
              })}
            </div>

            {/* Fresh Drinks & Popular Dishes Preview Strip */}
            <div>
              <p className="eye">POPULAR DISHES &amp; FRESH DRINKS</p>
              <div className="gallery-strip">
                {SHOWCASE_GALLERY.map((item) => (
                  <Link key={item.title} className="gallery-tile" to="/restaurants">
                    <img src={item.img} alt={item.title} loading="lazy" />
                    <b>{item.title}</b>
                    <span>{item.sub}</span>
                  </Link>
                ))}
              </div>
            </div>

            {/* Quick Start Prompts */}
            <div className="pan" style={{ marginBottom: '12px' }}>
              <p className="eye">ASK GENIE TO SHOW DISHES, RESTAURANTS OR CHECK HEALTH SAFETY</p>
              <div className="chips">
                {[
                  'Show biryani in Chennai under ₹300',
                  'What food is safe for my health conditions and allergens?',
                  'Show vegetarian South Indian dishes in Bengaluru',
                  'What is in my cart?',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    className="chip"
                    disabled={isStreaming}
                    onClick={() => sendMessage(sample)}
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Full-Screen Unified Conversation Stream */}
        <section className="ai-stream-area" aria-label="AI Genie Full Conversation" aria-live="polite">
          {chatError && (
            <p className="err" role="alert" style={{ marginBottom: '10px' }}>
              {chatError}
            </p>
          )}

          {quickCartNotice && (
            <div className="note" role="status">
              <div className="row">
                <span>{quickCartNotice}</span>
                {conflictDish ? (
                  <button type="button" className="btn sm w" onClick={handleClearAndAdd}>
                    Clear {restaurant?.name || 'cart'} &amp; add {conflictDish.name}
                  </button>
                ) : (
                  itemCount > 0 && (
                    <Link className="btn p sm" to="/checkout">
                      Go to checkout ({itemCount}) →
                    </Link>
                  )
                )}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div key={msg.id} className={`chat-msg full ${msg.role}`}>
              <p className="eye">{msg.role === 'user' ? 'YOU' : 'TWIGGY GENIE AI'}</p>
              <div className="chat-msg-text">
                {msg.text || (msg.pending ? activeToolLabel || 'Thinking…' : '')}
              </div>

              {msg.visuals && msg.visuals.length > 0 && (
                <AgentVisualResults
                  visuals={msg.visuals}
                  onQuickAdd={handleQuickAdd}
                  addingDishId={addingDishId}
                />
              )}

              {msg.tools && msg.tools.length > 0 && (
                <div className="tool-trace">
                  {msg.tools.map((t, i) => (
                    <div key={`${t.tool}-${i}`} className="tool-step">
                      <span>
                        {t.label} ({t.tool})
                      </span>
                      <span className={`tag ${t.status === 'error' ? 'g' : 'open'}`}>
                        {t.status === 'running'
                          ? 'Running'
                          : t.status === 'error'
                          ? 'Blocked'
                          : t.summary || 'Done'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {activeToolLabel && isStreaming && (
            <p className="fine" role="status">
              Activity: {activeToolLabel}
            </p>
          )}

          {lastOrder?.order_code && inConversation && (
            <div className="note" style={{ marginTop: '10px', marginBottom: 0 }}>
              <div className="row">
                <span>
                  Latest order <b>{lastOrder.order_code}</b> ({lastOrder.status})
                </span>
                <Link className="btn sm w" to={`/tracking?order=${lastOrder.order_code}`}>
                  Track order map →
                </Link>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </section>

        {/* Single Unified Sticky Bottom Composer (never jumps to a second top box!) */}
        <form className="ai-composer" onSubmit={handleAsk}>
          <input
            name="q"
            aria-label="Message Twiggy Genie"
            placeholder="Ask Genie anything — e.g. Show biryani in Chennai under ₹300, or ask if a dish suits your health…"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={isStreaming}
          />
          <button className="btn p" type="submit" disabled={isStreaming || !prompt.trim()}>
            {isStreaming ? 'Thinking…' : 'Send →'}
          </button>
        </form>
      </div>
    </AppLayout>
  );
}

export default DashboardPage;
