-- 022 · Traspaso de animales entre ganaderías: venta o entrega con su historia completa.
-- El vendedor genera un código (se guarda solo su hash), el comprador lo acepta escogiendo la
-- finca de destino y el vendedor confirma: doble confirmación antes de mover nada.
-- La tabla relaciona dos organizaciones, así que solo la usa el servidor en contexto
-- administrativo; las escrituras en cada ganadería siguen pasando por RLS.
-- Borrar una ganadería o una cuenta (administración de la plataforma) arrastra sus traspasos.

CREATE TABLE animal_transfer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  seller_org_id uuid NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  seller_farm_id uuid NOT NULL REFERENCES farm(id) ON DELETE CASCADE,
  animal_ids uuid[] NOT NULL CHECK (cardinality(animal_ids) BETWEEN 1 AND 200),
  note text,
  status text NOT NULL DEFAULT 'pendiente'
    CHECK (status IN ('pendiente','aceptada','completada','cancelada','rechazada')),
  created_by uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  buyer_org_id uuid REFERENCES organization(id) ON DELETE SET NULL,
  buyer_farm_id uuid REFERENCES farm(id) ON DELETE SET NULL,
  accepted_by uuid REFERENCES app_user(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  closed_by uuid REFERENCES app_user(id) ON DELETE SET NULL,
  closed_at timestamptz,
  -- Animal entregado → animal nuevo en la ganadería que recibe.
  result jsonb,
  CHECK (buyer_org_id IS NULL OR buyer_org_id <> seller_org_id)
);
CREATE INDEX animal_transfer_seller ON animal_transfer (seller_org_id, created_at DESC);
CREATE INDEX animal_transfer_buyer ON animal_transfer (buyer_org_id, created_at DESC);

ALTER TABLE animal_transfer ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON animal_transfer FROM anon, authenticated';
  END IF;
END $$;
