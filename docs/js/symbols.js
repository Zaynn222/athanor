export const SYMBOLS = {
  soleil: { label: 'Essentiel', color: '#8E1B22', path: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.4"/>' },
  antimoine: { label: 'Antimoine', color: '#14203F', path: '<circle cx="12" cy="16" r="6"/><path d="M12 10V2M8.5 5h7"/>' },
  lune: { label: 'À revoir', color: '#5E6B84', path: '<path d="M15 3a9.5 9.5 0 1 0 0 18 8 8 0 0 1 0-18z"/>' },
  feu: { label: 'Opération', color: '#0B1020', path: '<path d="M12 4l9 16H3z"/>' },
  etoile: { label: 'Découverte', color: '#8E1B22', path: '<path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z"/>' },
};

export function icon(path, size = 24) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

export const COLORS = {
  or: { label: 'Or', value: '#F2C94C' },
  bleu: { label: 'Bleu', value: '#8FAEF0' },
  rouge: { label: 'Rouge', value: '#F09099' },
  argent: { label: 'Argent', value: '#AFBBD0' },
};

export const BASE_TAGS = ['Important', 'À revoir'];
