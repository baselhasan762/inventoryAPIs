
import http from 'k6/http';
import { check } from 'k6';

export const options = {
    vus: 10,
    duration: '20s',
};

const BASE_URL = 'http://localhost:8081/api/v1';

export function setup() {
    const res = http.post(`${BASE_URL}/auth/login`,
        JSON.stringify({ email: 'admin@inventory.com', password: __ENV.ADMIN_PASSWORD }),
        { headers: { 'Content-Type': 'application/json' } });

    check(res, { 'logged in': (r) => r.status === 200 });
    return { token: res.json('accessToken') };
}

export default function (data) {
    const res = http.get(`${BASE_URL}/products?page=0&size=20`, {
        headers: { Authorization: `Bearer ${data.token}` },
    });

    check(res, { 'status is 200': (r) => r.status === 200 });
}