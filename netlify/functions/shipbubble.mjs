// Netlify Function: Shipbubble live delivery-rate proxy.
// Required Netlify environment variables:
//   SHIPBUBBLE_API_KEY
//   SHIPBUBBLE_SENDER_ADDRESS_CODE

const API_BASE = 'https://api.shipbubble.com/v1';
const FASHION_CATEGORY_ID = Number(process.env.SHIPBUBBLE_CATEGORY_ID || 98246239);

const json = (statusCode, payload) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  },
  body: JSON.stringify(payload)
});

async function shipbubbleRequest(path, body) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.SHIPBUBBLE_API_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.status !== 'success') {
    const detail = Array.isArray(payload.errors) ? payload.errors.join('; ') : '';
    throw new Error(payload.message || detail || `Shipbubble request failed (${response.status}).`);
  }
  return payload;
}

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { status: 'failed', message: 'Method not allowed.' });

  const apiKey = process.env.SHIPBUBBLE_API_KEY;
  console.log('[Shipbubble diagnostic]', {
  keyExists: Boolean(apiKey),
  keyLength: apiKey?.trim().length || 0,
  keyStartsCorrectly: apiKey?.trim().startsWith('sb_prod_') || false,
  senderCodeExists: Boolean(process.env.SHIPBUBBLE_SENDER_ADDRESS_CODE)
});
  const senderAddressCode = Number(process.env.SHIPBUBBLE_SENDER_ADDRESS_CODE);
  if (!apiKey || !senderAddressCode) {
    return json(503, {
      status: 'failed',
      message: 'Shipping is not configured yet. Please contact Timenon support.'
    });
  }

  try {
    const input = JSON.parse(event.body || '{}');
    const recipient = input?.recipient || {};
    const items = input?.package_items;
    const dimension = input?.package_dimension;

    if (!recipient.name || !recipient.email || !recipient.phone || !recipient.address) {
      return json(400, { status: 'failed', message: 'Complete recipient details and delivery address are required.' });
    }
    if (!Array.isArray(items) || items.length === 0 || !dimension?.length || !dimension?.width || !dimension?.height) {
      return json(400, { status: 'failed', message: 'Package items, weights and dimensions are required.' });
    }

    // Shipbubble requires a validated recipient address code before rate lookup.
    const validated = await shipbubbleRequest('/shipping/address/validate', {
      name: String(recipient.name).slice(0, 120),
      email: String(recipient.email).slice(0, 160),
      phone: String(recipient.phone).slice(0, 40),
      address: String(recipient.address).slice(0, 500)
    });
    const recipientAddressCode = Number(validated?.data?.address_code);
    if (!recipientAddressCode) throw new Error('Shipbubble could not validate this delivery address. Please add a more precise address.');

    const nowParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const dateParts = Object.fromEntries(nowParts.map(part => [part.type, part.value]));
    const pickupDate = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;

    const rates = await shipbubbleRequest('/shipping/fetch_rates', {
      sender_address_code: senderAddressCode,
      reciever_address_code: recipientAddressCode,
      pickup_date: pickupDate,
      category_id: FASHION_CATEGORY_ID,
      package_items: items.map(item => ({
        name: String(item.name || 'Timenon item').slice(0, 120),
        description: String(item.description || 'Fashion item').slice(0, 300),
        unit_weight: String(Number(item.unit_weight)),
        unit_amount: String(Number(item.unit_amount)),
        quantity: String(Math.max(1, Math.floor(Number(item.quantity) || 1)))
      })),
      package_dimension: {
        length: Number(dimension.length),
        width: Number(dimension.width),
        height: Number(dimension.height)
      }
    });

    return json(200, rates);
  } catch (error) {
    console.error('[Shipbubble function]', error);
    return json(502, {
      status: 'failed',
      message: error.message || 'Unable to retrieve shipping rates right now.'
    });
  }
};
