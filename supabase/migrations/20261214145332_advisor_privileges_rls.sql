-- Trigger functions are invoked by their triggers, not by application roles.
REVOKE EXECUTE ON FUNCTION public.delete_auth_user_data() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_user_security_fields() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_auth_user_verification() FROM PUBLIC, anon, authenticated;

-- KYC reviews are authenticated administrator operations.
REVOKE EXECUTE ON FUNCTION public.review_kyc_account(UUID, VARCHAR, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.review_kyc_document(UUID, VARCHAR, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_kyc_account(UUID, VARCHAR, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_kyc_document(UUID, VARCHAR, TEXT) TO authenticated;

ALTER POLICY developer_members_self_or_admin ON public.developer_members
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());

ALTER POLICY kyc_select_own_or_admin ON public.kyc_documents
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());

ALTER POLICY projects_creator_insert ON public.projects
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.developer_members dm
        WHERE dm.developer_id = projects.developer_id
          AND dm.user_id = (SELECT auth.uid())
      )
      OR EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = (SELECT auth.uid())
          AND u.role IN ('owner', 'agent')
          AND u.verification_status = 'approved'
      )
    )
  );

ALTER POLICY properties_owner_insert ON public.properties
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = (SELECT auth.uid())
        AND users.role IN ('owner', 'agent')
        AND users.verification_status = 'approved'
    )
  );

ALTER POLICY properties_owner_select ON public.properties
  USING (owner_id = (SELECT auth.uid()) OR public.is_admin());

ALTER POLICY property_amenities_owner_insert ON public.property_amenities
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.properties
      WHERE properties.id = property_amenities.property_id
        AND properties.owner_id = (SELECT auth.uid())
    )
  );

ALTER POLICY property_amenities_owner_select ON public.property_amenities
  USING (
    EXISTS (
      SELECT 1 FROM public.properties
      WHERE properties.id = property_amenities.property_id
        AND (properties.owner_id = (SELECT auth.uid()) OR public.is_admin())
    )
  );

ALTER POLICY property_media_owner_insert ON public.property_media
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.properties
      WHERE properties.id = property_media.property_id
        AND properties.owner_id = (SELECT auth.uid())
    )
  );

ALTER POLICY property_media_owner_select ON public.property_media
  USING (
    EXISTS (
      SELECT 1 FROM public.properties
      WHERE properties.id = property_media.property_id
        AND (properties.owner_id = (SELECT auth.uid()) OR public.is_admin())
    )
  );

ALTER POLICY property_verification_owner_insert ON public.property_verification_documents
  WITH CHECK (
    owner_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.properties
      WHERE properties.id = property_verification_documents.property_id
        AND properties.owner_id = (SELECT auth.uid())
    )
  );

ALTER POLICY property_verification_owner_select ON public.property_verification_documents
  USING (owner_id = (SELECT auth.uid()) OR public.is_admin());

ALTER POLICY users_select_self_or_admin ON public.users
  USING (id = (SELECT auth.uid()) OR public.is_admin());

ALTER POLICY users_update_self_contact ON public.users
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));