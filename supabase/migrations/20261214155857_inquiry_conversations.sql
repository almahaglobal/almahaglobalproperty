CREATE OR REPLACE FUNCTION private.can_use_inquiry_messaging()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM auth.users AS auth_user
      JOIN public.users AS profile ON profile.id = auth_user.id
      WHERE auth_user.id = (SELECT auth.uid())
        AND auth_user.email_confirmed_at IS NOT NULL
        AND profile.verification_status = 'approved'
    );
$$;

REVOKE ALL ON FUNCTION private.can_use_inquiry_messaging() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.can_use_inquiry_messaging() TO authenticated;

REVOKE INSERT ON public.property_inquiries FROM PUBLIC, anon, authenticated;
REVOKE INSERT (
  property_id, agent_id, name, phone, email, message,
  project_id, project_unit_type_id, budget, consent, user_id
) ON public.property_inquiries FROM PUBLIC, anon, authenticated;
GRANT INSERT (
  property_id, agent_id, name, phone, email, message,
  project_id, project_unit_type_id, budget, consent, user_id
) ON public.property_inquiries TO authenticated;

REVOKE UPDATE ON public.property_inquiries FROM PUBLIC, anon, authenticated;
REVOKE UPDATE (reply_body, replied_at, replied_by, status)
  ON public.property_inquiries FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS property_inquiries_public_insert ON public.property_inquiries;
CREATE POLICY property_inquiries_verified_insert ON public.property_inquiries
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.can_use_inquiry_messaging())
    AND user_id = (SELECT auth.uid())
    AND consent = true
    AND status = 'new'
    AND (
      (project_id IS NOT NULL AND property_id IS NULL)
      OR (
        property_id IS NOT NULL
        AND project_id IS NULL
        AND EXISTS (
          SELECT 1 FROM public.properties AS published_property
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

ALTER POLICY property_inquiries_sender_or_manager_read ON public.property_inquiries
  USING (
    (SELECT private.can_use_inquiry_messaging())
    AND (
      user_id = (SELECT auth.uid())
      OR public.is_admin()
      OR (project_id IS NOT NULL AND public.can_manage_project(project_id))
      OR EXISTS (
        SELECT 1 FROM public.properties AS inquired_property
        WHERE inquired_property.id = property_inquiries.property_id
          AND (
            inquired_property.owner_id = (SELECT auth.uid())
            OR EXISTS (
              SELECT 1 FROM public.agents AS assigned_agent
              WHERE assigned_agent.id = inquired_property.agent_id
                AND assigned_agent.user_id = (SELECT auth.uid())
            )
          )
      )
    )
  );

DROP POLICY IF EXISTS property_inquiries_manager_reply ON public.property_inquiries;

CREATE TABLE public.property_inquiry_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id uuid NOT NULL REFERENCES public.property_inquiries(id) ON DELETE CASCADE,
  sender_id uuid REFERENCES public.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX property_inquiry_messages_thread_idx
  ON public.property_inquiry_messages (inquiry_id, created_at, id);

ALTER TABLE public.property_inquiry_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.property_inquiry_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.property_inquiry_messages TO authenticated;
GRANT INSERT (inquiry_id, body) ON public.property_inquiry_messages TO authenticated;

CREATE POLICY inquiry_messages_participant_read ON public.property_inquiry_messages
  FOR SELECT TO authenticated
  USING (
    (SELECT private.can_use_inquiry_messaging())
    AND EXISTS (
      SELECT 1 FROM public.property_inquiries AS inquiry
      WHERE inquiry.id = property_inquiry_messages.inquiry_id
        AND inquiry.user_id IS NOT NULL
    )
  );

CREATE POLICY inquiry_messages_participant_insert ON public.property_inquiry_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.can_use_inquiry_messaging())
    AND sender_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.property_inquiries AS inquiry
      WHERE inquiry.id = property_inquiry_messages.inquiry_id
        AND inquiry.user_id IS NOT NULL
    )
  );