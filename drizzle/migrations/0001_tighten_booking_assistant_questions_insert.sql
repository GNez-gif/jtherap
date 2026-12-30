DROP POLICY IF EXISTS "Visitors can submit booking assistant questions" ON public.booking_assistant_questions;

CREATE POLICY "Visitors can submit valid booking assistant questions"
ON public.booking_assistant_questions
FOR INSERT
TO anon, authenticated
WITH CHECK (
  char_length(btrim(question)) BETWEEN 2 AND 2000
  AND char_length(email) BETWEEN 3 AND 254
  AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  AND (context IS NULL OR char_length(context) <= 4000)
  AND created_at BETWEEN now() - interval '5 minutes' AND now() + interval '5 minutes'
);