import clsx from 'clsx';

export interface BrandLogoProps {
  variant?: 'full' | 'mark' | 'icon';
  theme?: 'light' | 'dark';
  className?: string;
  alt?: string;
  height?: number | string;
}

/**
 * Composant officiel du logo ARCHIVA.
 * Variantes :
 *  - 'full' : Logo complet avec baseline « Système de Gestion Intégré, de Traçabilité et d'Archivage »
 *  - 'mark' : Logo horizontal compact (ARCHIVA sans baseline)
 *  - 'icon' : Monogramme « A » stylisé avec dossier
 * Thème :
 *  - 'light' (par défaut) : texte bleu marine pour fonds clairs
 *  - 'dark' : lettrage blanc adapté aux fonds sombres (sidebar, bannières sombres)
 */
export function BrandLogo({
  variant = 'mark',
  theme = 'light',
  className,
  alt = "ARCHIVA — Système de Gestion Intégré, de Traçabilité et d'Archivage",
  height,
}: BrandLogoProps) {
  let src = '/brand/archiva-mark.png';

  if (variant === 'icon') {
    src = '/brand/archiva-icon.png';
  } else if (variant === 'full') {
    src = theme === 'dark' ? '/brand/archiva-logo-dark.png' : '/brand/archiva-logo.png';
  } else {
    src = theme === 'dark' ? '/brand/archiva-mark-dark.png' : '/brand/archiva-mark.png';
  }

  return (
    <img
      src={src}
      alt={alt}
      className={clsx('select-none object-contain transition-opacity', className)}
      style={height ? { height } : undefined}
      loading="eager"
      decoding="async"
    />
  );
}
