---
type: concept
status: decided
updated: 2026-10-05
sources:
  - [[../raw/project-conversation]]
---

# Shotgun Parts

Crafting is constrained to shotgun configuration rather than broad item production.

Three-part model:

| Slot | Choice it changes |
| --- | --- |
| Barrel | range, spread, penetration |
| Trigger | fire rate, burst behavior, reload cadence |
| Grip | recoil control, handling, movement while firing |

Each slot starts with a base part and can receive an enchantment plus a possible additional modifier. This is a balancing-critical system and should remain constrained until its trade-offs are tested.

Ammunition has separate `npcDamage` and `terrainDamage` values. It can therefore be powerful against enemies without automatically becoming a universal digging tool, or vice versa.

Parts should come chiefly from NPC trade, elite encounters, and boss rewards.

Related: [[alcohol-economy]], [[game-loop]], [[../decisions/differentiation]].
