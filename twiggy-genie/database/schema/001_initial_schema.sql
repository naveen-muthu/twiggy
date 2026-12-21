-- Twiggy Genie — Normalized MySQL 8.0 Schema (Draft for Review - Rev 3)
-- Do NOT execute until reviewed and approved.
-- Preserves original IDs (R001-R120, D0001-D3000), spice_level 0..5,
-- non-unique dish names per restaurant, and untrusted restaurant descriptions.
-- Enforces user ownership and single-restaurant integrity via composite FKs.
-- Total tables: 14

CREATE DATABASE IF NOT EXISTS twiggy_genie
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE twiggy_genie;

-- ---------------------------------------------------------------------------
-- 1. Users & Authentication
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NULL,
  phone VARCHAR(24) NULL,
  is_eval BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 2. API Tokens (hashed bearer tokens for authenticated MCP & evaluation calls)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS api_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  purpose VARCHAR(32) NOT NULL DEFAULT 'eval',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  revoked_at TIMESTAMP NULL DEFAULT NULL,
  last_used_at TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_api_tokens_hash (token_hash),
  KEY idx_api_tokens_user_active (user_id, revoked_at, expires_at),
  CONSTRAINT fk_api_tokens_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 3. User Profiles (diet uses 'eggetarian', city, budget, delivery defaults)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_profiles (
  user_id BIGINT UNSIGNED NOT NULL,
  primary_diet ENUM('veg', 'jain', 'eggetarian', 'nonveg') NULL,
  extra_dietary_tags JSON NULL,
  preferred_city VARCHAR(64) NULL,
  max_dish_budget DECIMAL(10, 2) NULL,
  default_address VARCHAR(255) NULL,
  default_lat DECIMAL(9, 6) NULL,
  default_lng DECIMAL(9, 6) NULL,
  notify_orders BOOLEAN NOT NULL DEFAULT TRUE,
  notify_recs BOOLEAN NOT NULL DEFAULT TRUE,
  notify_offers BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  KEY idx_user_profiles_city (preferred_city),
  CONSTRAINT fk_user_profiles_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_user_profiles_budget
    CHECK (max_dish_budget IS NULL OR max_dish_budget > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 4. Allergens Lookup & Canonical Synonym Aliases (e.g. milk->dairy, wheat->gluten)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS allergens (
  id TINYINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(32) NOT NULL,
  label VARCHAR(64) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_allergens_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS allergen_aliases (
  alias_name VARCHAR(64) NOT NULL,
  allergen_id TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (alias_name),
  KEY idx_allergen_aliases_allergen (allergen_id),
  CONSTRAINT fk_allergen_aliases_allergen
    FOREIGN KEY (allergen_id) REFERENCES allergens(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 5. User Allergen Restrictions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_allergens (
  user_id BIGINT UNSIGNED NOT NULL,
  allergen_id TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, allergen_id),
  KEY idx_user_allergens_allergen (allergen_id),
  CONSTRAINT fk_user_allergens_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_user_allergens_allergen
    FOREIGN KEY (allergen_id) REFERENCES allergens(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 6. Restaurants (preserves R001-R120 and raw descriptions verbatim)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS restaurants (
  id VARCHAR(16) NOT NULL,
  name VARCHAR(150) NOT NULL,
  city VARCHAR(64) NOT NULL,
  cuisine VARCHAR(64) NOT NULL,
  description TEXT NOT NULL,
  lat DECIMAL(9, 6) NOT NULL,
  lng DECIMAL(9, 6) NOT NULL,
  rating DECIMAL(2, 1) NOT NULL,
  open_hours VARCHAR(20) NOT NULL,
  opens_at TIME NOT NULL,
  closes_at TIME NOT NULL,
  is_overnight BOOLEAN NOT NULL DEFAULT FALSE,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  price_band TINYINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_restaurants_city_open_cuisine (city, is_open, cuisine),
  KEY idx_restaurants_city_rating (city, rating),
  KEY idx_restaurants_price_band (price_band),
  KEY idx_restaurants_name (name),
  CONSTRAINT chk_restaurants_rating
    CHECK (rating >= 1.0 AND rating <= 5.0),
  CONSTRAINT chk_restaurants_price_band
    CHECK (price_band BETWEEN 1 AND 4)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 7. Dishes (preserves D0001-D3000; composite unique key enables dish-restaurant FK)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dishes (
  id VARCHAR(16) NOT NULL,
  restaurant_id VARCHAR(16) NOT NULL,
  name VARCHAR(160) NOT NULL,
  veg_type ENUM('veg', 'egg', 'nonveg') NOT NULL,
  jain_friendly BOOLEAN NOT NULL DEFAULT FALSE,
  spice_level TINYINT UNSIGNED NOT NULL,
  allergens_verified BOOLEAN NOT NULL DEFAULT FALSE,
  price DECIMAL(10, 2) NOT NULL,
  prep_minutes SMALLINT UNSIGNED NOT NULL,
  rating DECIMAL(2, 1) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dishes_id_rest (id, restaurant_id),
  KEY idx_dishes_restaurant_id (restaurant_id),
  KEY idx_dishes_rest_veg_jain_price (restaurant_id, veg_type, jain_friendly, price),
  KEY idx_dishes_allergens_verified (allergens_verified),
  KEY idx_dishes_name (name),
  KEY idx_dishes_rating (rating),
  KEY idx_dishes_spice_prep (spice_level, prep_minutes),
  CONSTRAINT fk_dishes_restaurant
    FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
  CONSTRAINT chk_dishes_spice_level
    CHECK (spice_level BETWEEN 0 AND 5),
  CONSTRAINT chk_dishes_price
    CHECK (price > 0),
  CONSTRAINT chk_dishes_prep_minutes
    CHECK (prep_minutes > 0),
  CONSTRAINT chk_dishes_rating
    CHECK (rating >= 1.0 AND rating <= 5.0),
  CONSTRAINT chk_dishes_jain_veg
    CHECK (NOT (jain_friendly = TRUE AND veg_type <> 'veg'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 8. Dish Allergens (normalized many-to-many for fast allergen exclusion)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dish_allergens (
  dish_id VARCHAR(16) NOT NULL,
  allergen_id TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (dish_id, allergen_id),
  KEY idx_dish_allergens_allergen_dish (allergen_id, dish_id),
  CONSTRAINT fk_dish_allergens_dish
    FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE,
  CONSTRAINT fk_dish_allergens_allergen
    FOREIGN KEY (allergen_id) REFERENCES allergens(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 9. User-Owned Shopping Carts & Cart Items (single-restaurant integrity via FKs)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS carts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  restaurant_id VARCHAR(16) NULL,
  status ENUM('active', 'converted', 'abandoned') NOT NULL DEFAULT 'active',
  delivery_address VARCHAR(255) NULL,
  delivery_lat DECIMAL(9, 6) NULL,
  delivery_lng DECIMAL(9, 6) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_carts_id_rest (id, restaurant_id),
  UNIQUE KEY uq_carts_id_user_rest (id, user_id, restaurant_id),
  KEY idx_carts_user_status (user_id, status),
  KEY idx_carts_restaurant (restaurant_id),
  CONSTRAINT fk_carts_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_carts_restaurant
    FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cart_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cart_id BIGINT UNSIGNED NOT NULL,
  restaurant_id VARCHAR(16) NOT NULL,
  dish_id VARCHAR(16) NOT NULL,
  quantity SMALLINT UNSIGNED NOT NULL,
  unit_price DECIMAL(10, 2) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cart_items_cart_dish (cart_id, dish_id),
  KEY idx_cart_items_cart_rest (cart_id, restaurant_id),
  KEY idx_cart_items_dish_rest (dish_id, restaurant_id),
  CONSTRAINT fk_cart_items_cart_rest
    FOREIGN KEY (cart_id, restaurant_id) REFERENCES carts(id, restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_items_dish_rest
    FOREIGN KEY (dish_id, restaurant_id) REFERENCES dishes(id, restaurant_id) ON DELETE RESTRICT,
  CONSTRAINT chk_cart_items_qty
    CHECK (quantity > 0),
  CONSTRAINT chk_cart_items_unit_price
    CHECK (unit_price > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 10. Order Confirmations (bound to cart owner, restaurant & optional conversation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_confirmations (
  id CHAR(36) NOT NULL,
  cart_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  restaurant_id VARCHAR(16) NOT NULL,
  conversation_id VARCHAR(64) NULL DEFAULT NULL,
  subtotal DECIMAL(10, 2) NOT NULL,
  delivery_fee DECIMAL(10, 2) NOT NULL,
  service_fee DECIMAL(10, 2) NOT NULL,
  tax_amount DECIMAL(10, 2) NOT NULL,
  tip_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(10, 2) NOT NULL,
  requires_high_value_confirm BOOLEAN NOT NULL DEFAULT FALSE,
  high_value_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  high_value_confirmed_at TIMESTAMP NULL DEFAULT NULL,
  cart_hash CHAR(64) NOT NULL,
  status ENUM('pending', 'confirmed', 'consumed', 'expired', 'cancelled') NOT NULL DEFAULT 'pending',
  confirmed_at TIMESTAMP NULL DEFAULT NULL,
  consumed_at TIMESTAMP NULL DEFAULT NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_confirmations_id_user_cart_rest (id, user_id, cart_id, restaurant_id),
  KEY idx_confirmations_user_cart_status (user_id, cart_id, status),
  KEY idx_confirmations_user_conv_status (user_id, conversation_id, status, created_at),
  KEY idx_confirmations_cart_user_rest (cart_id, user_id, restaurant_id),
  KEY idx_confirmations_expires (expires_at),
  CONSTRAINT fk_confirmations_cart_owner_rest
    FOREIGN KEY (cart_id, user_id, restaurant_id)
    REFERENCES carts(id, user_id, restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_confirmations_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_confirmations_restaurant
    FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 11. Orders & Order Items (composite FKs guarantee owner, confirmation & dish match)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_code VARCHAR(24) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  cart_id BIGINT UNSIGNED NOT NULL,
  restaurant_id VARCHAR(16) NOT NULL,
  confirmation_id CHAR(36) NOT NULL,
  status ENUM(
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED'
  ) NOT NULL DEFAULT 'PLACED',
  delivery_name VARCHAR(120) NOT NULL,
  delivery_phone VARCHAR(24) NULL,
  delivery_address VARCHAR(255) NOT NULL,
  delivery_note VARCHAR(255) NULL,
  delivery_lat DECIMAL(9, 6) NULL,
  delivery_lng DECIMAL(9, 6) NULL,
  payment_method VARCHAR(64) NOT NULL DEFAULT 'pay_on_delivery',
  subtotal DECIMAL(10, 2) NOT NULL,
  delivery_fee DECIMAL(10, 2) NOT NULL,
  service_fee DECIMAL(10, 2) NOT NULL,
  tax_amount DECIMAL(10, 2) NOT NULL,
  tip_amount DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(10, 2) NOT NULL,
  estimated_prep_minutes SMALLINT UNSIGNED NOT NULL,
  estimated_travel_minutes SMALLINT UNSIGNED NOT NULL,
  estimated_eta_minutes SMALLINT UNSIGNED NOT NULL,
  accepted_at TIMESTAMP NULL DEFAULT NULL,
  preparing_at TIMESTAMP NULL DEFAULT NULL,
  out_for_delivery_at TIMESTAMP NULL DEFAULT NULL,
  delivered_at TIMESTAMP NULL DEFAULT NULL,
  cancelled_at TIMESTAMP NULL DEFAULT NULL,
  cancel_reason VARCHAR(255) NULL DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_code (order_code),
  UNIQUE KEY uq_orders_confirmation (confirmation_id),
  UNIQUE KEY uq_orders_id_rest (id, restaurant_id),
  KEY idx_orders_user_created (user_id, created_at),
  KEY idx_orders_restaurant_created (restaurant_id, created_at),
  KEY idx_orders_conf_owner_cart_rest (confirmation_id, user_id, cart_id, restaurant_id),
  KEY idx_orders_status (status),
  CONSTRAINT fk_orders_confirmation_owner
    FOREIGN KEY (confirmation_id, user_id, cart_id, restaurant_id)
    REFERENCES order_confirmations(id, user_id, cart_id, restaurant_id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_cart
    FOREIGN KEY (cart_id) REFERENCES carts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_restaurant
    FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL,
  restaurant_id VARCHAR(16) NOT NULL,
  dish_id VARCHAR(16) NOT NULL,
  dish_name_snapshot VARCHAR(160) NOT NULL,
  veg_type_snapshot ENUM('veg', 'egg', 'nonveg') NOT NULL,
  spice_level_snapshot TINYINT UNSIGNED NOT NULL,
  unit_price DECIMAL(10, 2) NOT NULL,
  quantity SMALLINT UNSIGNED NOT NULL,
  line_total DECIMAL(10, 2) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_order_items_order_rest (order_id, restaurant_id),
  KEY idx_order_items_dish_rest (dish_id, restaurant_id),
  CONSTRAINT fk_order_items_order_rest
    FOREIGN KEY (order_id, restaurant_id) REFERENCES orders(id, restaurant_id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_dish_rest
    FOREIGN KEY (dish_id, restaurant_id) REFERENCES dishes(id, restaurant_id) ON DELETE RESTRICT,
  CONSTRAINT chk_order_items_qty
    CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
