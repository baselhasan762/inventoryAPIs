import http from 'k6/http';
import { check, fail } from 'k6';

// Creates 10 categories, 5 locations and 2000 products, each with some stock.
// Run once against Docker: k6 run load-tests/seed.js
export const options = { vus: 1, iterations: 1 };

const BASE_URL = 'http://localhost:8081/api/v1';
const WORDS = ['Bolt', 'Screw', 'Cable', 'Drill', 'Glove', 'Hammer', 'Valve', 'Filter', 'Pump', 'Tape'];
// A prefix per run keeps SKUs and codes unique, so the script can run again
const RUN = Date.now().toString(36);

export default function () {
    const headers = authHeaders();

    const categoryIds = WORDS.map((word) =>
        create('/categories', { name: `${word}s ${RUN}` }, headers));

    const locationIds = [1, 2, 3, 4, 5].map((i) =>
        create('/locations', { name: `Warehouse ${i}`, code: `${RUN}-W${i}` }, headers));

    for (let i = 0; i < 2000; i++) {
        const productId = create('/products', {
            sku: `${RUN}-${i}`,
            name: `${WORDS[i % WORDS.length]} ${i}`,
            categoryId: categoryIds[i % categoryIds.length],
            unitPrice: 10.0,
            costPrice: 6.0,
            unitOfMeasure: 'pcs',
            reorderLevel: randomInt(0, 50),
        }, headers);

        create('/stock-movements', {
            productId,
            locationId: locationIds[i % locationIds.length],
            type: 'IN',
            quantity: randomInt(1, 100),
            reason: 'Seed data',
        }, headers);
    }
}

function authHeaders() {
    const res = http.post(`${BASE_URL}/auth/login`,
        JSON.stringify({ email: 'admin@inventory.com', password: __ENV.ADMIN_PASSWORD }),
        { headers: { 'Content-Type': 'application/json' } });
    if (res.status !== 200) fail(`login failed: ${res.status}`);
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${res.json('accessToken')}` };
}

function create(path, body, headers) {
    const res = http.post(`${BASE_URL}${path}`, JSON.stringify(body), { headers });
    if (!check(res, { 'created': (r) => r.status === 201 })) fail(`${path} failed: ${res.status} ${res.body}`);
    return res.json('id');
}

function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
