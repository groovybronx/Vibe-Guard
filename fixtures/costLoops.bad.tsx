import { useEffect, useState } from "react";

export function ChatSummary({ prompt }: { prompt: string }) {
  const [summary, setSummary] = useState("");
  const [count, setCount] = useState(0);

  // Cas 1 : Appel réseau dans useEffect sans tableau de dépendances (boucle infinie au re-render)
  useEffect(() => {
    fetch("/api/generate", {
      method: "POST",
      body: JSON.stringify({ prompt }),
    })
      .then((res) => res.json())
      .then((data) => setSummary(data.text));
  });

  // Cas 2 : Dépendance mutée dans le même useEffect avec appel API
  useEffect(() => {
    fetch("/api/track", { method: "POST" }).then(() => {
      setCount(count + 1);
    });
  }, [count]);

  return <div>{summary}</div>;
}
