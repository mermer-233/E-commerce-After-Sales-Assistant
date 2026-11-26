CREATE TABLE shop_inventory (
  owner text NOT NULL,
  sku text NOT NULL,
  available integer NOT NULL CHECK (available >= 0),
  PRIMARY KEY(owner,sku)
);
CREATE TABLE shop_orders (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  number text NOT NULL,
  order_data jsonb NOT NULL,
  source text NOT NULL DEFAULT '本地模拟订单',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner,number)
);
ALTER TABLE cases ADD COLUMN shop_order_id uuid REFERENCES shop_orders(id);
ALTER TABLE cases ADD COLUMN customer_report jsonb;
CREATE TABLE aftersales (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES shop_orders(id),
  case_id uuid UNIQUE REFERENCES cases(id),
  quantity integer NOT NULL CHECK(quantity>0),
  description text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','processing','waiting_customer','shipped','resolved','closed')),
  carrier text,
  tracking text,
  shipped_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX aftersales_active_order ON aftersales(order_id) WHERE state NOT IN ('resolved','closed');
CREATE TABLE aftersales_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES aftersales(id) ON DELETE CASCADE,
  kind text NOT NULL,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shop_stock_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner text NOT NULL,
  sku text NOT NULL,
  case_id uuid UNIQUE REFERENCES cases(id),
  quantity integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
