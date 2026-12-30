import { FormEvent, useState } from "react";
import { CheckCircle, Loader2, MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

type AssistantResponse = {
  answer: string;
  needsHuman: boolean;
};

type EscalationResponse = {
  ok: boolean;
  ownerNotified: boolean;
};

const suggestedQuestions = [
  "How do telehealth appointments work on the road?",
  "Do you help with DOT physical preparation?",
  "What can I expect at the first consultation?",
];

const BookingAssistant = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [escalationQuestion, setEscalationQuestion] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [escalating, setEscalating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const askQuestion = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    setError(null);
    setEscalationQuestion(null);
    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: trimmed }];
    setMessages(nextMessages);
    setQuestion("");
    setLoading(true);

    try {
      const { data, error: invokeError } = await supabase.functions.invoke("booking-assistant", {
        body: {
          action: "ask",
          question: trimmed,
          history: messages.slice(-6),
        },
      });

      if (invokeError) throw invokeError;
      const result = data as AssistantResponse;
      if (!result || typeof result.answer !== "string" || typeof result.needsHuman !== "boolean") {
        throw new Error("Unexpected assistant response");
      }

      setMessages([...nextMessages, { role: "assistant", content: result.answer }]);
      if (result.needsHuman) setEscalationQuestion(trimmed);
    } catch {
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content: "I couldn't reach the booking helper just now. You can try again, or send your question to the team below.",
        },
      ]);
      setEscalationQuestion(trimmed);
    } finally {
      setLoading(false);
    }
  };

  const handleAsk = (event: FormEvent) => {
    event.preventDefault();
    void askQuestion(question);
  };

  const handleEscalation = async (event: FormEvent) => {
    event.preventDefault();
    if (!escalationQuestion || !email.trim() || escalating) return;

    setEscalating(true);
    setError(null);

    try {
      const context = messages
        .slice(-4)
        .map((message) => `${message.role === "user" ? "Visitor" : "Helper"}: ${message.content}`)
        .join("\n");
      const { data, error: invokeError } = await supabase.functions.invoke("booking-assistant", {
        body: {
          action: "escalate",
          question: escalationQuestion,
          email: email.trim(),
          context,
          website,
        },
      });

      if (invokeError) throw invokeError;
      const result = data as EscalationResponse;
      if (!result?.ok) throw new Error("Question was not saved");

      const confirmation = result.ownerNotified
        ? "Thanks — your question has been sent to the Junek Therapeutics team. They can follow up using the email you provided."
        : "Thanks — your question has been saved for the Junek Therapeutics team. They can follow up using the email you provided.";
      setMessages((current) => [...current, { role: "assistant", content: confirmation }]);
      setEscalationQuestion(null);
      setEmail("");
    } catch {
      setError("I couldn't send your question. Please try again, or call +1 (312) 544-9897.");
    } finally {
      setEscalating(false);
    }
  };

  return (
    <section aria-labelledby="booking-assistant-title" className="mt-12 max-w-3xl mx-auto">
      <div className="bg-card border border-border rounded-3xl shadow-warm overflow-hidden">
        <div className="p-6 sm:p-8 border-b border-border bg-muted/60">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-2xl bg-secondary/10 flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5 text-secondary" />
            </div>
            <div>
              <h2 id="booking-assistant-title" className="text-2xl font-heading font-extrabold text-foreground">
                Questions before you book?
              </h2>
              <p className="mt-2 text-sm text-muted-foreground font-body leading-relaxed">
                Ask about appointments, telehealth visits, DOT physical preparation, and what to expect.
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 sm:p-8">
          <div className="flex flex-wrap gap-2">
            {suggestedQuestions.map((suggested) => (
              <button
                key={suggested}
                type="button"
                disabled={loading}
                onClick={() => void askQuestion(suggested)}
                className="text-left text-xs sm:text-sm font-heading font-semibold text-secondary bg-secondary/5 border border-secondary/15 rounded-full px-4 py-2 hover:bg-secondary/10 transition-colors disabled:opacity-50"
              >
                {suggested}
              </button>
            ))}
          </div>

          {messages.length > 0 && (
            <div className="mt-6 space-y-4" aria-live="polite">
              {messages.map((message, index) => (
                <div key={`${message.role}-${index}`} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm font-body leading-relaxed whitespace-pre-line ${
                      message.role === "user"
                        ? "bg-secondary text-secondary-foreground rounded-br-md"
                        : "bg-muted text-foreground rounded-bl-md"
                    }`}
                  >
                    {message.content}
                  </div>
                </div>
              ))}
            </div>
          )}

          {loading && (
            <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="w-4 h-4 animate-spin" />
              Looking through the site information...
            </div>
          )}

          <form onSubmit={handleAsk} className="mt-6">
            <label htmlFor="booking-question" className="sr-only">
              Ask a booking question
            </label>
            <Textarea
              id="booking-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask about appointments, telehealth, or preparing for your DOT physical..."
              rows={3}
              maxLength={1000}
              disabled={loading}
              className="rounded-2xl resize-none"
            />
            <Button
              type="submit"
              disabled={loading || !question.trim()}
              className="mt-3 bg-secondary text-secondary-foreground hover:bg-teal-dark font-heading font-bold rounded-full px-6"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Ask the helper
            </Button>
          </form>

          {escalationQuestion && !loading && (
            <form onSubmit={handleEscalation} className="mt-6 rounded-2xl border border-secondary/20 bg-secondary/5 p-5">
              <h3 className="font-heading font-bold text-foreground">Want the team to answer this?</h3>
              <p className="mt-2 text-sm text-muted-foreground font-body leading-relaxed">
                Leave your email and I'll pass along your question: <span className="font-medium text-foreground">“{escalationQuestion}”</span>
              </p>
              <label htmlFor="booking-question-email" className="sr-only">
                Your email address
              </label>
              <Input
                id="booking-question-email"
                type="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Your email address"
                className="mt-4 bg-background"
              />
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
                className="hidden"
                aria-hidden="true"
              />
              {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
              <Button
                type="submit"
                disabled={escalating || !email.trim()}
                className="mt-4 bg-primary text-primary-foreground hover:bg-primary/90 font-heading font-bold rounded-full px-6"
              >
                {escalating ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                {escalating ? "Sending..." : "Send my question"}
              </Button>
            </form>
          )}

          <p className="mt-5 text-xs text-muted-foreground font-body leading-relaxed">
            Answers are based on the information on this site. Please don't include medical records or sensitive health details.
          </p>
        </div>
      </div>
    </section>
  );
};

export default BookingAssistant;
