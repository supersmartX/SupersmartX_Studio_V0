import Image from 'next/image';

interface BrandLogoProps {
  size?: 'sm' | 'md';
  /** 'light' renders the wordmark in white for dark/photo surfaces (auth hero panel). */
  tone?: 'default' | 'light';
}

export function BrandLogo({ size = 'md', tone = 'default' }: BrandLogoProps) {
  const px = size === 'sm' ? 28 : 32;
  return (
    <div className="flex items-center gap-2.5">
      <Image
        src="/brand/studio/supersmartx_studio_symbol_transparent.svg"
        alt="SupersmartX Studio"
        width={px}
        height={px}
        className="rounded shrink-0"
        unoptimized
        priority
      />
      <span className={`${size === 'sm' ? 'text-lg' : 'text-xl'} font-semibold leading-none tracking-tight ${tone === 'light' ? 'text-white' : 'text-text-primary'}`}>SupersmartX</span>
    </div>
  );
}
