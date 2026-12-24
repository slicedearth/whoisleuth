export const exampleAssociations = {
  host: 'links.shop.example', path: '/offer/private/5',
  android: ['1','2'].map((version, index) => ({
    package: 'example.shop', version, httpsHosts: ['links.shop.example'], certificate: (index ? 'ab' : 'cd').repeat(32),
  })),
  assetlinks: [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {namespace: 'android_app', package_name: 'example.shop', sha256_cert_fingerprints: ['cd'.repeat(32)]},
  }],
  apple: [{identifier: 'TEAM000001.example.shop', version: '1', domains: ['applinks:links.shop.example']}],
  applinks: {details: [{appIDs: ['TEAM000001.example.shop'], components: [
    {'/': '/offer/private/*', exclude: true}, {'/': '/offer/*'},
  ]}]},
  rpId: 'identity.example', relatedOrigins: {origins: ['https://links.shop.example']},
};
