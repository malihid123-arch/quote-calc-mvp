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

function enqueueOffline(key, record, reason = "offline_fallback") {
  const queue = readOfflineQueue(key);
  const entry = {
    ...record,
    offline: true,
    fallback_reason: reason,
    saved_offline_at: new Date().toISOString()
  };
  queue.push(entry);
  writeOfflineQueue(key, queue);
  return entry;
}

function toFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function isUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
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
    body: body !== null ? JSON.stringify(body) : undefined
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
    const err = new Error(
      typeof data === "object" && data?.message
        ? `${data.message} (${res.status})`
        : `Supabase ${method} ${table} failed (${res.status})`
    );
    err.status = res.status;
    err.details = data;
    throw err;
  }

  return data;
}

export const FixQuoteAPI = {
  async saveProvider(payload) {
    const record = {
      business_name: String(payload?.business_name || "").trim(),
      phone: String(payload?.phone || "").trim(),
      area: String(payload?.area || "גוש דן והשרון").trim(),
      trade: String(payload?.trade || "synthetic_grass").trim(),
      base_price_per_sqm: toFiniteNumber(payload?.base_price_per_sqm, 100),
      min_order_fee: toFiniteNumber(payload?.min_order_fee, 1500),
      lead_time_days: Math.max(1, Math.round(toFiniteNumber(payload?.lead_time_days, 5))),
      status: "pending_review"
    };

    try {
      await supabaseRequest("providers", {
        method: "POST",
        body: record,
        prefer: "return=minimal"
      });
      return { ok: true, offline: false, record };
    } catch (err) {
      console.error("[FixQuoteAPI.saveProvider]", err.status || err.message, err.details || "");
      const entry = enqueueOffline(STORAGE_KEYS.providers, record, err.message);
      return { ok: false, offline: true, error: err.message, details: err.details, record: entry };
    }
  },

  async submitLead({ quote, lead }) {
    const rawQuoteId = String(quote?.quote_id || "").trim();
    const quoteId = rawQuoteId || `FQ-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const providerId = isUuid(quote?.provider_id) ? quote.provider_id : null;

    const snapshotRecord = {
      quote_id: quoteId,
      provider_id: providerId,
      trade: String(quote?.trade || "synthetic_grass").trim(),
      sqm: toFiniteNumber(quote?.sqm, 0),
      calculated_price: toFiniteNumber(quote?.calculated_price, 0),
      params: quote?.params && typeof quote.params === "object" ? quote.params : {}
    };

    const leadRecord = {
      quote_id: quoteId,
      provider_id: providerId,
      client_name: String(lead?.client_name || "").trim(),
      client_phone: String(lead?.client_phone || "").trim(),
      notes: String(lead?.notes || "").trim(),
      status: "new"
    };

    try {
      // 1. שמירת ה-Snapshot קודם (תואם ל-FK ב-leads)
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

      return { ok: true, offline: false, quote_id: quoteId };
    } catch (err) {
      console.error("[FixQuoteAPI.submitLead]", err.status || err.message, err.details || "");
      const entry = enqueueOffline(
        STORAGE_KEYS.leads,
        { ...leadRecord, snapshot: snapshotRecord },
        err.message
      );
      return { ok: false, offline: true, error: err.message, details: err.details, record: entry };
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
