/** Variables d'environnement lues au build (voir src/config/online.ts). Toutes sont PUBLIQUES : elles finissent dans la page. */
interface ImportMetaEnv {
  /** Adresse du projet Supabase (point de rencontre des parties en ligne). */
  readonly VITE_SUPABASE_URL?: string;
  /** Clé publique du projet Supabase (« publishable key », ou ancienne clé « anon »). Jamais une clé secrète. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
