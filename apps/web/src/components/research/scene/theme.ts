/** Scene material palette — crisp architectural studio edition. UI equivalents live in research-tokens.css. */
export const palette = {
    background: '#dfe7ee',
    floor: '#cfd8e0',
    apron: '#c2cdd8',
    line: '#f8fafc',
    grid: '#b7c4d0',
    steel: '#475569',
    dark: '#0f172a',
    rail: '#94a3b8',
    belt: '#1e293b',
    carton: '#c89b62',
    label: '#fffdf7',
    selection: '#0d9488',
    error: '#e11d48',
    warning: '#d97706',
    good: '#10b981',
    ghost: '#6366f1',
    zone: ['#0d9488', '#2563eb', '#7c3aed', '#d97706'],
};
export const zoneColor = (index: number) =>
    palette.zone[((index % palette.zone.length) + palette.zone.length) % palette.zone.length];
