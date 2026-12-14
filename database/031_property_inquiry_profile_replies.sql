-- Link signed-in property enquiries to customer accounts and keep replies in the site inbox.
ALTER TABLE public.property_inquiries
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reply_body TEXT,
  ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS replied_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'property_inquiries_reply_body_length_check'
      AND conrelid = 'public.property_inquiries'::regclass
  ) THEN
    ALTER TABLE public.property_inquiries
      ADD CONSTRAINT property_inquiries_reply_body_length_check
      CHECK (reply_body IS NULL OR char_length(btrim(reply_body)) BETWEEN 1 AND 10000);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS property_inquiries_user_created_idx
  ON public.property_inquiries(user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

REVOKE INSERT (user_id) ON public.property_inquiries FROM PUBLIC, anon, authenticated;
GRANT INSERT (user_id) ON public.property_inquiries TO authenticated;
GRANT UPDATE (reply_body, replied_at, replied_by, status)
  ON public.property_inquiries TO authenticated;

DROP POLICY IF EXISTS project_inquiries_public_insert ON public.property_inquiries;
DROP POLICY IF EXISTS property_inquiries_public_insert ON public.property_inquiries;
CREATE POLICY property_inquiries_public_insert ON public.property_inquiries
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    consent = true
    AND status = 'new'
    AND (user_id IS NULL OR user_id = (SELECT auth.uid()))
    AND (
      (project_id IS NOT NULL AND property_id IS NULL)
      OR (
        property_id IS NOT NULL
        AND project_id IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.properties AS published_property
          WHERE published_property.id = property_inquiries.property_id
            AND published_property.status IN ('available', 'approved', 'verified')
            AND (
              property_inquiries.agent_id IS NULL
              OR property_inquiries.agent_id = published_property.agent_id
            )
        )
      )
    )
  );

DROP POLICY IF EXISTS project_inquiries_manager_read ON public.property_inquiries;
DROP POLICY IF EXISTS property_inquiries_manager_read ON public.property_inquiries;
DROP POLICY IF EXISTS property_inquiries_sender_or_manager_read ON public.property_inquiries;
CREATE POLICY property_inquiries_sender_or_manager_read ON public.property_inquiries
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_admin()
    OR (project_id IS NOT NULL AND public.can_manage_project(project_id))
    OR EXISTS (
      SELECT 1
      FROM public.properties AS inquired_property
      WHERE inquired_property.id = property_inquiries.property_id
        AND (
          inquired_property.owner_id = (SELECT auth.uid())
          OR EXISTS (
            SELECT 1
            FROM public.agents AS assigned_agent
            WHERE assigned_agent.id = inquired_property.agent_id
              AND assigned_agent.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS property_inquiries_manager_reply ON public.property_inquiries;
CREATE POLICY property_inquiries_manager_reply ON public.property_inquiries
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (project_id IS NOT NULL AND public.can_manage_project(project_id))
    OR EXISTS (
      SELECT 1
      FROM public.properties AS inquired_property
      WHERE inquired_property.id = property_inquiries.property_id
        AND (
          inquired_property.owner_id = (SELECT auth.uid())
          OR EXISTS (
            SELECT 1
            FROM public.agents AS assigned_agent
            WHERE assigned_agent.id = inquired_property.agent_id
              AND assigned_agent.user_id = (SELECT auth.uid())
          )
        )
    )
  )
  WITH CHECK (
    (
      public.is_admin()
      OR (project_id IS NOT NULL AND public.can_manage_project(project_id))
      OR EXISTS (
        SELECT 1
        FROM public.properties AS inquired_property
        WHERE inquired_property.id = property_inquiries.property_id
          AND (
            inquired_property.owner_id = (SELECT auth.uid())
            OR EXISTS (
              SELECT 1
              FROM public.agents AS assigned_agent
              WHERE assigned_agent.id = inquired_property.agent_id
                AND assigned_agent.user_id = (SELECT auth.uid())
            )
          )
      )
    )
    AND status = 'replied'
    AND reply_body IS NOT NULL
    AND replied_at IS NOT NULL
    AND replied_by = (SELECT auth.uid())
  );
