// Cas 1 : Lecture propre côté serveur
export const openaiKey = process.env.OPENAI_API_KEY;
export const stripeKey = process.env.STRIPE_SECRET_KEY;

// Cas 2 : Variable publique légitime (non sensible)
export const publicAppUrl = process.env.NEXT_PUBLIC_APP_URL;

// Cas 3 : Placeholders vides ou exemples documentés
export const exampleConfig = {
  apiKey: "",
  placeholder: "YOUR_API_KEY_HERE",
};
