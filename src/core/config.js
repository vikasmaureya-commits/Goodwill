/* Public settings only (the providers mark these as safe for the browser). Secret keys belong in backend/.env.
   Leave empty to run the prototype in demo mode without a backend.
   When you fill them in, also add the API and Supabase addresses to the Content-Security-Policy in index.html. */
window.GW_CFG = {
  API_URL: '',              // e.g. http://localhost:8000 or https://api.your-domain.de
  SUPABASE_URL: '',         // https://xxxx.supabase.co
  SUPABASE_KEY: '',         // publishable key (sb_publishable_...)
  STRIPE_KEY: ''            // publishable key (pk_test_... / pk_live_...)
};
