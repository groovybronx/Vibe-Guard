import { useEffect, useState } from "react";

export function UserProfile({ userId }: { userId: string }) {
  const [profile, setProfile] = useState<string | null>(null);

  // Tableau de dépendances propre et stable
  useEffect(() => {
    let cancelled = false;

    fetch(`/api/users/${userId}`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) {
          setProfile(data.name);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  return <div>{profile ?? "Chargement..."}</div>;
}
