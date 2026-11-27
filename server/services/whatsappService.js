import axios from 'axios';
import { getGroupSettings } from './settingsService.js';

/** Graph API host (WHATSAPP_API_BASE overrides it for tests). */
const GRAPH = () => (process.env.WHATSAPP_API_BASE || 'https://graph.facebook.com').replace(/\/+$/, '');

/** Normalises a phone number to E.164 digits without '+', e.g. 919876543210 */
export const normalizePhone = (phone, defaultCountryCode = '91') => {
  if (!phone) return null;
  let digits = String(phone).replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  digits = digits.replace(/^0+/, '');
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  return digits;
};

export const isWhatsAppConfigured = async () => {
  const cfg = await getGroupSettings('whatsapp');
  return Boolean(cfg.whatsapp_enabled && cfg.whatsapp_phone_number_id && cfg.whatsapp_access_token);
};

/**
 * Sends a text message via the Meta WhatsApp Cloud API.
 * Note: outside a 24h customer-service window Meta only delivers approved
 * template messages; pass `template` ({ name, language, components }) for that.
 * Returns { sent, messageId?, error? } and never throws.
 */
export const sendWhatsAppMessage = async ({ to, message, template = null }) => {
  try {
    const cfg = await getGroupSettings('whatsapp');
    if (!cfg.whatsapp_enabled || !cfg.whatsapp_phone_number_id || !cfg.whatsapp_access_token) {
      return { sent: false, error: 'WhatsApp is not configured. Configure it in Admin > Settings > WhatsApp.' };
    }
    const phone = normalizePhone(to, cfg.whatsapp_default_country_code);
    if (!phone) return { sent: false, error: 'Recipient has no phone number.' };

    const payload = template
      ? {
          messaging_product: 'whatsapp',
          to: phone,
          type: 'template',
          template: {
            name: template.name,
            language: { code: template.language || 'en' },
            ...(template.components && { components: template.components })
          }
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: phone,
          type: 'text',
          text: { preview_url: true, body: message }
        };

    const { data } = await axios.post(
      `${GRAPH()}/${cfg.whatsapp_api_version}/${cfg.whatsapp_phone_number_id}/messages`,
      payload,
      {
        headers: { Authorization: `Bearer ${cfg.whatsapp_access_token}`, 'Content-Type': 'application/json' },
        timeout: 15000
      }
    );
    return { sent: true, messageId: data?.messages?.[0]?.id || null };
  } catch (error) {
    const apiMessage = error.response?.data?.error?.message;
    console.error(`[WhatsApp Error]: ${apiMessage || error.message}`);
    return { sent: false, error: apiMessage || error.message };
  }
};

/** Template message object for sendWhatsAppMessage: body variables {{1}}, {{2}} ... in order. */
export const templateMessage = (name, language, params = []) => ({
  name,
  language: language || 'en',
  ...(params.length && {
    components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p ?? '').replace(/\s*\n\s*/g, ' ').slice(0, 1000) || '-' })) }]
  })
});

/** Number of {{n}} variables in a template body text. */
export const countTemplateParams = (text = '') => {
  const nums = [...String(text).matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
};

/**
 * Approved templates of the WhatsApp Business Account (setting whatsapp_business_account_id):
 * [{ name, language, category, body, params }]. Needs a token with whatsapp_business_management.
 */
export const listTemplates = async () => {
  const cfg = await getGroupSettings('whatsapp');
  if (!cfg.whatsapp_access_token) throw new Error('WhatsApp is not configured.');
  if (!cfg.whatsapp_business_account_id) throw new Error('Add the WhatsApp Business Account id in Admin > Settings > WhatsApp to list templates.');
  const out = [];
  let url = `${GRAPH()}/${cfg.whatsapp_api_version}/${encodeURIComponent(cfg.whatsapp_business_account_id)}/message_templates`;
  let params = { fields: 'name,language,status,category,components', limit: 100 };
  for (let page = 0; page < 5 && url; page += 1) {
    try {
      const { data } = await axios.get(url, { params, headers: { Authorization: `Bearer ${cfg.whatsapp_access_token}` }, timeout: 15000 });
      for (const t of data.data || []) {
        if (t.status !== 'APPROVED') continue;
        const body = (t.components || []).find((c) => c.type === 'BODY')?.text || '';
        out.push({ name: t.name, language: t.language, category: t.category, body, params: countTemplateParams(body) });
      }
      url = data.paging?.next || null;
      params = undefined;
    } catch (error) {
      throw new Error(error.response?.data?.error?.message || error.message);
    }
  }
  return out;
};

export default { sendWhatsAppMessage, normalizePhone, isWhatsAppConfigured, templateMessage, countTemplateParams, listTemplates };
