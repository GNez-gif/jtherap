CREATE TABLE public.booking_assistant_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  question text NOT NULL,
  email text NOT NULL,
  context text
);

GRANT INSERT ON public.booking_assistant_questions TO anon, authenticated;
GRANT ALL ON public.booking_assistant_questions TO service_role;

ALTER TABLE public.booking_assistant_questions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Visitors can submit booking assistant questions"
ON public.booking_assistant_questions
FOR INSERT
TO anon, authenticated
WITH CHECK (true);

CREATE INDEX booking_assistant_questions_created_at_idx
ON public.booking_assistant_questions (created_at DESC);