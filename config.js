// غيّر القيم دي من Supabase → Project Settings → API
window.APP_CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR-ANON-KEY',
  // الدومين الداخلي للإيميلات الوهمية (لازم يكون نفس EMAIL_DOMAIN في الـ Edge Function)
  EMAIL_DOMAIN: 'cable.local',
};
