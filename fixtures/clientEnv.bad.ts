// Secret exposed via public client-side env prefixes (Next.js / Vite)
export const leakedClientSecret = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;
export const leakedViteSecret = import.meta.env.VITE_OPENAI_API_KEY;
