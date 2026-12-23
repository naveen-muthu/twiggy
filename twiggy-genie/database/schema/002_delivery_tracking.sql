-- Additive migration for real-world live delivery-partner GPS tracking
-- Separate from the order status simulator; enforces strict foreign key ownership via orders.id

CREATE TABLE IF NOT EXISTS order_delivery_locations (
  order_id BIGINT UNSIGNED NOT NULL,
  lat DECIMAL(9, 6) NOT NULL,
  lng DECIMAL(9, 6) NOT NULL,
  accuracy_meters DECIMAL(8, 2) NULL DEFAULT NULL,
  heading_deg DECIMAL(6, 2) NULL DEFAULT NULL,
  speed_mps DECIMAL(6, 2) NULL DEFAULT NULL,
  source VARCHAR(48) NOT NULL DEFAULT 'test_gps',
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (order_id),
  CONSTRAINT fk_order_delivery_locations_order
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT chk_odl_lat
    CHECK (lat >= -90 AND lat <= 90),
  CONSTRAINT chk_odl_lng
    CHECK (lng >= -180 AND lng <= 180)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
