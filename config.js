/*
 * matchfinder® — configuration
 * ---------------------------------------------------------------------------
 * This is the ONLY file you edit to configure the site.
 *
 *  SUPABASE_URL / SUPABASE_KEY
 *      Your project URL and the public "publishable" (or anon) key from
 *      Supabase → Project Settings → API Keys. This key is safe to ship in a
 *      browser. Never put a secret / service_role key in this file.
 *
 *  ADMIN_EMAIL
 *      The account that can open the Admin tab and approve payments.
 *      Must match the email checked inside supabase-secure.sql (is_admin()).
 *
 *  PAY
 *      Payment instructions shown at checkout. Replace with your real JazzCash
 *      / Easypaisa account number and title before taking live payments.
 *
 *  PLANS
 *      Prices (PKR), duration, monthly match limit, ground-booking discount
 *      and Match AI access for every plan. The UI and rules read from here.
 *
 *  TOP_GROUNDS
 *      Matchfinder's Sialkot ground network. Match AI checks live ground
 *      slots first, then these partner grounds' opening hours, when it
 *      finalises a match ground.
 *
 *  AGENT_URL
 *      Optional. Leave "" to use the built-in Match AI (works offline, uses
 *      only your site's data). Set to your own POST endpoint to plug in an LLM
 *      that receives { message, history, context } and returns { text }.
 */
window.MF_CONFIG = Object.freeze({
  SUPABASE_URL: "https://qafjjhmyzqvhuwipnzhe.supabase.co",
  SUPABASE_KEY: "sb_publishable_tfilQwFIw-8i8u3PE2PxZw_Yuu2zHB8",
  ADMIN_EMAIL: "ch.zain.yasir1@gmail.com",

  BRAND: "matchfinder",
  SUPPORT_EMAIL: "ch.zain.yasir1@gmail.com",
  CITY: "Sialkot",
  SIALKOT_ONLY: true,

  PAY: {
    method: "JazzCash / Easypaisa / Bank transfer",
    account: "03XX-XXXXXXX",
    name: "Your account title",
    note: "Send the exact plan amount to the admin JazzCash account above. Your plan activates after the admin verifies your transaction ID."
  },

  /* Free plan cannot hold real matches — it is a demo preview. */
  FREE_CHALLENGES: 0,
  FREE_DEMO_ONLY: true,

  PLANS: [
    {
      id: "free",
      name: "Free",
      tagline: "See how matchfinder works — demo only",
      price: 0,
      days: 30,
      matchLimit: 0,
      groundDiscountPct: 0,
      ai: false,
      demoOnly: true,
      badge: "Demo preview",
      badgeIcon: "info",
      featured: false,
      perks: [
        "Demo preview of Match AI, ground finalisation and posters",
        "Browse Sialkot open slots and top grounds",
        "List your club profile and open slots",
        "No real matches can be held on Free — upgrade to play"
      ]
    },
    {
      id: "starter",
      name: "Starter",
      tagline: "For teams that play every week",
      price: 299,
      days: 30,
      matchLimit: 6,
      groundDiscountPct: 10,
      ai: true,
      demoOnly: false,
      badge: "10% off grounds",
      badgeIcon: "shield",
      featured: false,
      perks: [
        "6 matches every month",
        "10% off ground bookings across Sialkot",
        "Match AI access — find slots, grounds and finalise matches",
        "AI lineup poster + after-match result poster",
        "Phone numbers unlock when a match is accepted"
      ]
    },
    {
      id: "pro",
      name: "Pro",
      tagline: "For busy teams and league regulars",
      price: 499,
      days: 30,
      matchLimit: 25,
      groundDiscountPct: 20,
      ai: true,
      demoOnly: false,
      badge: "Most popular",
      badgeIcon: "star",
      featured: true,
      perks: [
        "25 matches every month",
        "20% off ground bookings — the best rate in Sialkot",
        "Full Match AI with priority ground search",
        "Unlimited AI lineup & after-match posters",
        "Everything in Starter, built for busy squads"
      ]
    }
  ],

  /* Discounts are read from PLANS; kept here as a quick lookup as well. */
  GROUND_DISCOUNTS: { starter: 10, pro: 20 },

  /* Partner ground network in Sialkot used by Match AI ground finalisation.
     Price numbers are PKR per hour before the team's plan discount. */
  TOP_GROUNDS: [
    { id: "jinnah", name: "Jinnah Stadium Ground", area: "Sialkot Cantt", address: "Jinnah Stadium, Sialkot Cantonment", price: "Rs 3,500 / hour", priceValue: 3500, open: "15:00", close: "23:00", surface: "Natural grass · 11-a-side" },
    { id: "garrison", name: "Garrison Football Ground", area: "Sialkot Cantt", address: "Garrison Road, Sialkot Cantonment", price: "Rs 4,000 / hour", priceValue: 4000, open: "16:00", close: "23:30", surface: "Natural grass · 11-a-side" },
    { id: "paris", name: "Paris Road Football Turf", area: "Paris Road", address: "Paris Road, near Allama Iqbal Chowk, Sialkot", price: "Rs 2,500 / hour", priceValue: 2500, open: "16:00", close: "01:00", surface: "FIFA turf · 7-a-side" },
    { id: "kashmir", name: "Kashmir Road Mini Arena", area: "Kashmir Road", address: "Kashmir Road, Sialkot", price: "Rs 2,200 / hour", priceValue: 2200, open: "17:00", close: "00:00", surface: "Futsal turf · 5-a-side" },
    { id: "daska", name: "Daska Road Sports Complex", area: "Daska Road", address: "Daska Road, Sialkot", price: "Rs 2,800 / hour", priceValue: 2800, open: "15:30", close: "23:30", surface: "Natural grass · 9-a-side" },
    { id: "modeltown", name: "Model Town Football Court", area: "Model Town", address: "Model Town Link Road, Sialkot", price: "Rs 2,600 / hour", priceValue: 2600, open: "16:00", close: "23:30", surface: "FIFA turf · 7-a-side" },
    { id: "hillview", name: "Hill View Football Turf", area: "Sialkot Cantt", address: "Hill View Road, Sialkot Cantonment", price: "Rs 3,000 / hour", priceValue: 3000, open: "16:00", close: "00:00", surface: "FIFA turf · 7-a-side" },
    { id: "muradpur", name: "Muradpur Sports Complex", area: "Muradpur", address: "Muradpur Chowk, Sialkot", price: "Rs 2,400 / hour", priceValue: 2400, open: "15:00", close: "23:00", surface: "Natural grass · 7-a-side" }
  ],

  AGENT_URL: ""
});