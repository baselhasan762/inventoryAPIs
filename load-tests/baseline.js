import http from 'k6/http';
import {check} from 'k6';


export const options ={
    stages:[
        {duration:'30s',target :20},
        {duration: '30s',target: 50},
        { duration: '2m', target: 50 },
        { duration: '30s', target: 0 },

    ],
    // Per-endpoint thresholds also make k6 print a separate result for each endpoint
    thresholds:{
        http_req_failed:['rate<0.01'],
        'http_req_duration{name:products-list}':['p(95)<500'],
        'http_req_duration{name:products-search}':['p(95)<500'],
        'http_req_duration{name:stock-levels}': ['p(95)<500'],
        'http_req_duration{name:low-stock}':['p(95)<500']
    }
}

const BASE_URL = 'http://localhost:8081/api/v1';
const WORDS = ['Bolt', 'Screw', 'Cable', 'Drill', 'Glove', 'Hammer', 'Valve', 'Filter', 'Pump', 'Tape'];

export function setup() {
    const res = http.post(`${BASE_URL}/auth/login`,
        JSON.stringify({ email: 'admin@inventory.com', password: __ENV.ADMIN_PASSWORD }),
        { headers: { 'Content-Type': 'application/json' } });
    check(res, { 'logged in': (r) => r.status === 200 });
    return { token: res.json('accessToken') };
}

export default function (data) {
    const params = (name) => ({ headers: { Authorization: `Bearer ${data.token}` }, tags: { name } });
    const page = Math.floor(Math.random() * 50);
    const word = WORDS[Math.floor(Math.random() * WORDS.length)];

    const responses = [
        http.get(`${BASE_URL}/products?page=${page}&size=20`, params('products-list')),
        http.get(`${BASE_URL}/products?search=${word}&size=20`, params('products-search')),
        http.get(`${BASE_URL}/stock-levels?page=${page}&size=20`, params('stock-levels')),
        http.get(`${BASE_URL}/products/low-stock`, params('low-stock')),
    ];
    responses.forEach((res) => check(res, { 'status 200': (r) => r.status === 200 }));
}