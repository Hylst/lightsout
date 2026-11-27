# Éteins Tout

**Éteins toutes les lumières.**

Éteins Tout, le puzzle des lumières : chaque pression inverse la case et ses quatre voisines. Quatre tailles, trois difficultés, défi du jour, indices et records locaux.

Joue ici : [games.hylst.fr/lightsout/](https://games.hylst.fr/lightsout/)

![Éteins Tout](og-image.png)

## Comment on joue

- Quatre tailles de grille de 3x3 à 6x6, trois difficultés calibrées de 5 à 11 pressions.
- Mode aléatoire, défi du jour et remise à zéro de la même grille.
- Solveur intégré : indice, nombre de pressions restantes et progression.
- Chrono au premier coup, compteur de pressions, annulation et records locaux par grille.
- Son et musique synthétisés avec Web Audio, plein écran, souris et tactile.

## Technique

- React 19, TypeScript, Vite 7 et Tailwind CSS 4.
- Build en un seul fichier `index.html`, sans dépendance à l'exécution.
- Aucune requête réseau pendant la partie, aucun compte, aucun cookie.

```bash
npm ci
npm run build
```

Le build sort dans `dist/`. Le fichier `index.html` suffit pour jouer ; `og-image.png` et `icon.webp` accompagnent la publication.

## Structure

```
src/App.tsx      plateau, solveur, sons, records
src/index.css    thème et animations
src/utils/cn.ts  fusion de classes
```

## Licence

AGPL-3.0-or-later. Voir `LICENSE`.

Jeu créé par Geoffroy (Hylst) avec l'aide d'une IA.
