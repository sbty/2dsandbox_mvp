---
type: concept
status: researched
updated: 2026-10-05
sources:
  - [[../sources/karpathy-llm-wiki]]
---

# Cell Sandbox

The world is represented as cells and can support destructible terrain, particles, fluids, and hazards. The long-term material scope includes flammable gas and steam in addition to solids and liquids. For this project, simulation complexity is a means to support route choice and boss tactics, not the game’s only selling point.

The target platform is PC browser and/or a dedicated client. Browser support should therefore lead the prototype architecture; a dedicated client is a later performance option.

The prior technical study is kept at `docs/RESEARCH-cellular-sandbox.md`. Future research ingestion should turn material and performance claims into source-linked pages here.

Related: [[pickaxe-and-terrain]], [[boss-and-progression]], [[../decisions/differentiation]].
