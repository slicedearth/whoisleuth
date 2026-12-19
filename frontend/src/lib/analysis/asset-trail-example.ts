const host = 'cdn.shop.example', hour = '2026-05-01T09:00:00Z';
export const trailExample = {
  hosts:[host], partners:['https://syndication.example'], coverage:'partial', from:hour, until:'2026-05-01T17:00:00Z',
  firstReport:'2026-05-01T13:15:00Z',
  bins:['https://shop-offer.example','https://syndication.example',null].flatMap(referrer =>
    ['logo','stylesheet'].map(role => ({host,referrer,role,hour,requests:4}))),
};
