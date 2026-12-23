import { HERO_FEATURE_IMAGES } from '../services/dishImages';

/**
 * Right-hand crimson culinary showcase shared by Login and Signup screens.
 */
function AuthArtPanel() {
  return (
    <aside className="auth-art">
      <div>
        <p className="eye">✦ TWIGGY GENIE · AI DINING CONCIERGE</p>
        <h2>Order smarter. Eat happier.</h2>
        <p>Your AI Food Ordering Assistant — powered by live kitchens, MCP tools, and dietary safety checks.</p>
      </div>

      <div className="auth-showcase" aria-hidden="true">
        <div className="auth-showcase-card">
          <img src={HERO_FEATURE_IMAGES.biryani} alt="Hyderabadi Biryani" />
          <b>Royal Biryanis</b>
          <span>Bengaluru · Hyderabad</span>
        </div>
        <div className="auth-showcase-card">
          <img src={HERO_FEATURE_IMAGES.butterChicken} alt="Butter Chicken" />
          <b>Chef Favorites</b>
          <span>Allergen &amp; diet guarded</span>
        </div>
      </div>

      <p style={{ fontSize: '12.5px', opacity: 0.85 }}>
        120 real kitchens · 3,000 curated dishes · Safe two-step checkout confirmation
      </p>
    </aside>
  );
}

export default AuthArtPanel;
