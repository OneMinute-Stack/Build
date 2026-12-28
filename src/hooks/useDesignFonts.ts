import { useEffect, useMemo, useState } from 'react';
import { fontAliases, type DesignFont } from '../services/designs/fontAssets';

export function useDesignFonts(designId: string, fonts: DesignFont[] = []) {
  const key = JSON.stringify(fonts.map(({ id, family, weight, style }) => ({ id, family, weight, style })));
  const aliases = useMemo(() => fontAliases(designId, fonts), [designId, key]);
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    let disposed = false; setErrors([]);
    const faces = fonts.map(font => new FontFace(aliases[font.family.toLowerCase()], `url(${font.dataURL})`, { weight: font.weight, style: font.style }));
    faces.forEach((face, index) => {
      document.fonts.add(face);
      void face.load().catch(() => { if (!disposed) setErrors(previous => [...previous, `Could not load ${fonts[index].family}. Reimport this font.`]); });
    });
    return () => { disposed = true; faces.forEach(face => document.fonts.delete(face)); };
  }, [aliases]);
  return { aliases, errors };
}
