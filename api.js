const SUPABASE_URL = "https://dhwcvhutbppharrwjnmx.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_oAC8durqa8p5DSTPuycxfA_3B2uUzus";

const STORAGE_KEYS = {
  leads: "fixquote_offline_leads_v1",
  providers: "fixquote_offline_providers_v1"
};

function readOfflineQueue(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(key, items) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

function enqueueOffline(key, record) {
  const queue = readOfflineQueue(key);
  const entry = {
    ...record,
    offline: true,
    saved_offline_at: new Date().toISOString()
  };
  queue.push(entry);
  writeOfflineQueue(key, queue);
  return [entry];
}

async function supabaseRequest(table, { method = "GET", body = null, query = "", prefer = "" } = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${table}${query}`;
  const headers = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    "Content-Type": "application/json"
  };

  if (prefer) {
    headers.Prefer = prefer;
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const err = new Error(`Supabase ${method} ${table} failed (${res.status})`);
    err.status = res.status;
    err.details = data;
    throw err;
  }

  return data;
}

export const FixQuoteAPI = {
  async saveProvider(payload) {
    const record = {
      business_name: payload.business_name,
      phone: payload.phone,
      area: payload.area,
      trade: payload.trade,
      base_price_per_sqm: payload.base_price_per_sqm ?? 100,
      min_order_fee: payload.min_order_fee ?? 1500,
      lead_time_days: payload.lead_time_days ?? 5,
      status: "pending_review"
    };

    try {
      const data = await supabaseRequest("providers", {
        method: "POST",
        body: record,
        prefer: "return=minimal"
      });
      return Array.isArray(data) ? data : [record];
    } catch (err) {
      console.error("[FixQuoteAPI.saveProvider]", err.status || err.message, err.details || "");
      return enqueueOffline(STORAGE_KEYS.providers, record);
    }
  },

  async submitLead({ quote, lead }) {
    const quoteId = quote?.quote_id || `FQ-${Date.now()}`;

    const snapshotRecord = {
      quote_id: quoteId,
      provider_id: quote?.provider_id ?? null,
      trade: quote?.trade,
      sqm: Number(quote?.sqm),
      calculated_price: Number(quote?.calculated_price),
      params: quote?.params ?? {}
    };

    const leadRecord = {
      quote_id: quoteId,
      provider_id: quote?.provider_id ?? null,
      client_name: lead?.client_name || "",
      client_phone: lead?.client_phone || "",
      notes: lead?.notes || "",
      status: "new"
    };

    try {
      // 1. שמירת ה-Snapshot קודם (נדרש עבור ה-Foreign Key ב-leads)
      await supabaseRequest("quote_snapshots", {
        method: "POST",
        body: snapshotRecord,
        prefer: "return=minimal"
      });

      // 2. שמירת הליד ללא return=representation כדי שלא ייחסם אם אין SELECT על leads
      await supabaseRequest("leads", {
        method: "POST",
        body: leadRecord,
        prefer: "return=minimal"
      });

      return [{ ok: true, quote_id: quoteId }];
    } catch (err) {
      console.error("[FixQuoteAPI.submitLead]", err.status || err.message, err.details || "");
      return enqueueOffline(STORAGE_KEYS.leads, {
        ...leadRecord,
        snapshot: snapshotRecord
      });
    }
  },

  async getVerifiedProviders(trade = null) {
    const filter = trade
      ? `?status=eq.verified&trade=eq.${encodeURIComponent(trade)}&order=business_name.asc`
      : "?status=eq.verified&order=business_name.asc";

    try {
      const data = await supabaseRequest("providers", {
        method: "GET",
        query: filter
      });
      return Array.isArray(data) ? data : [];
    } catch (err) {
      console.error("[FixQuoteAPI.getVerifiedProviders]", err.status || err.message, err.details || "");
      return [];
    }
  },

  getOfflineQueues() {
    return {
      leads: readOfflineQueue(STORAGE_KEYS.leads),
      providers: readOfflineQueue(STORAGE_KEYS.providers)
    };
  }
};

if (typeof window !== "undefined") {
  window.FixQuoteAPI = FixQuoteAPI;
}
