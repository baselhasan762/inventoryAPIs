import http from 'k6/http';

export const options={
    vus:10,
    duration:'20s',
};



export default function(){
    http.get('http://localhost:8081/actuator/health');
}
