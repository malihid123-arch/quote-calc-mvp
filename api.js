// api.js — חיבור FixQuote ל-Supabase עם גיבוי מקומי (localStorage)
export const FQ_CONFIG = {
  SUPABASE_URL: "https://dhwcvhutbppharrwjnmx.supabase.co",
  // החלף את המחרוזת שבתוך המירכאות במפתח הציבורי (anon / publishable) מ-Supabase
  SUPABASE_ANON_KEY: "PASTE_YOUR_ANON_KEY_HERE"
};

const headers = () => ({
  "Content-Type": "application/json",
  apikey: FQ_CONFIG.SUPABASE_ANON_KEY,
  Authorization: `Bearer ${FQ_CONFIG.SUPABASE_ANON_KEY}`,
  Prefer: "return=representation"
});

async function sbFetch(path, options = {}) {
  if (!FQ_CONFIG.SUPABASE_ANON_KEY || FQ_CONFIG.SUPABASE_ANON_KEY === "PASTE_YOUR_ANON_KEY_HERE") {
    throw new Error("Missing SUPABASE_ANON_KEY");
  }

  const url = `${FQ_CONFIG.SUPABASE_URL}/rest/v1/${path}`;
  const res = await fetch(url, {
    ...options,
    headers: { ...headers(), ...(options.headers || {}) }
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase error ${res.status}: ${errText}`);
  }

  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export const FixQuoteAPI = {
  // שליפת ספקים מאומתים בלבד (status = 'verified')
  async getProviders() {
    try {
      const data = await sbFetch("providers?select=*&status=eq.verified&order=created_at.desc");
      if (Array.isArray(data) && data.length > 0) {
        localStorage.setItem("fq_providers_cache", JSON.stringify(data));
      }
      return Array.isArray(data) ? data : [];
    } catch (err) {
      console.warn("FixQuoteAPI.getProviders fallback:", err.message);
      try {
        return JSON.parse(localStorage.getItem("fq_providers_cache") || "[]");
      } catch {
        return [];
      }
    }
  },

  // הוספת ספק חדש — נכנס תמיד כ-pending_review לבדיקה שלך
  async saveProvider(provider) {
    const payload = {
      business_name: provider.business_name || provider.name,
      phone: provider.phone,
      area: provider.area,
      trade: provider.trade,
      base_price_per_sqm: Number(provider.base_price_per_sqm ?? provider.base),
      min_order_fee: Number(provider.min_order_fee ?? provider.min ?? 0),
      lead_time_days: Number(provider.lead_time_days ?? provider.eta ?? 3),
      included: provider.included || "",
      excluded: provider.excluded || "",
      status: "pending_review"
    };

    try {
      return await sbFetch("providers", {
        method: "POST",
        body: JSON.stringify(payload)
      });
    } catch (err) {
      console.warn("FixQuoteAPI.saveProvider fallback:", err.message);
      const local = JSON.parse(localStorage.getItem("fq_pending_providers") || "[]");
      local.push({ ...payload, saved_offline_at: new Date().toISOString() });
      localStorage.setItem("fq_pending_providers", JSON.stringify(local));
      return [payload];
    }
  },

  // שמירת צילום מצב (Snapshot) וליד חדש
  async submitLead({ quote, lead }) {
    try {
      if (quote && quote.quote_id) {
        await sbFetch("quote_snapshots", {
          method: "POST",
          body: JSON.stringify({
            quote_id: quote.quote_id,
            provider_id: quote.provider_id || null,
            trade: quote.trade,
            sqm: Number(quote.sqm),
            calculated_price: Number(quote.calculated_price),
            params: quote.params || {}
          })
        });
      }

      return await sbFetch("leads", {
        method: "POST",
        body: JSON.stringify({
          quote_id: quote?.quote_id || null,
          provider_id: lead?.provider_id || quote?.provider_id || null,
          client_name: lead?.client_name || "",
          client_phone: lead?.client_phone || "",
          notes: lead?.notes || "",
          status: "new"
        })
      });
    } catch (err) {
      console.warn("FixQuoteAPI.submitLead fallback:", err.message);
      const local = JSON.parse(localStorage.getItem("fq_pending_leads") || "[]");
      local.push({ quote, lead, saved_offline_at: new Date().toISOString() });
      localStorage.setItem("fq_pending_leads", JSON.stringify(local));
      return [{ offline: true }];
    }
  },

  // יצירת Change Order לתיעוד פער בשטח לפני תחילת עבודה
  async createChangeOrder({ co_code, quote_id, reason, price_delta = 0 }) {
    const payload = {
      co_code,
      quote_id,
      reason,
      price_delta: Number(price_delta),
      status: "pending_client_approval"
    };

    try {
      return await sbFetch("change_orders", {
        method: "POST",
        body: JSON.stringify(payload)
      });
    } catch (err) {
      console.warn("FixQuoteAPI.createChangeOrder fallback:", err.message);
      const local = JSON.parse(localStorage.getItem("fq_pending_change_orders") || "[]");
      local.push({ ...payload, saved_offline_at: new Date().toISOString() });
      localStorage.setItem("fq_pending_change_orders", JSON.stringify(local));
      return [{ ...payload, offline: true }];
    }
  }
};

// חשיפה גלובלית כדי ש-index.html יוכל לקרוא לזה בקלות
window.FixQuoteAPI = FixQuoteAPI;
