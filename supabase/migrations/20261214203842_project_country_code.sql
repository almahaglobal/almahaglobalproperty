ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS country_code VARCHAR(2);
