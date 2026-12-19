const approved = { action: 'contact_support', sender: 'Support', label: '+61255500101', callback: '+61255500101',
  wrapper: null, platform: 'desk.example', tenant: 'orders', destination: 'help.example' };
const regional = { ...approved, label: '+61355500111', callback: '+61355500111' };
export const preflightExample = {
  market: 'AU', channel: 'SMS', deliveredAt: '2026-05-20T16:45:00Z', approved,
  exception: { market: 'AU', from: '2026-05-01T00:00:00Z', until: '2026-06-01T00:00:00Z', route: regional },
  draft: regional, delivered: { ...regional, callback: 'tel:+61355500112', wrapper: 'track.example', destination: null },
};
