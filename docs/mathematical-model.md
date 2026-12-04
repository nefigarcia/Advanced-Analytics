# Warehouse network optimization model

Implementation: `backend/app/optimization/model.py`. Solver: Google OR-Tools `pywraplp` with SCIP (falls back to CBC). Validation: `backend/tests/test_optimization.py`.

The model is a two-echelon, multi-product, capacitated facility-location mixed-integer linear program:

```text
plants m ──(z: inbound tons)──► warehouses w ──(x: outbound tons)──► demand regions c
```

## Sets

| Symbol | Meaning |
|---|---|
| M | plants |
| W = W_E ∪ W_C | existing and candidate warehouses |
| C | customer demand regions |
| P | products (SKUs) |
| A_out ⊆ W×C×P | feasible outbound arcs: the warehouse stocks p, region c demands p, the lane is not blocked and not longer than `max_lane_distance_miles` |
| A_in ⊆ M×W×P | feasible inbound arcs: the plant makes p, the warehouse stocks p, the lane is not blocked |

## Parameters

| Symbol | Meaning | Unit |
|---|---|---|
| d_cp | annual demand (history or forecast, × (1 + growth)) | t/yr |
| F_w | fixed operating cost when open (× scenario cost multiplier) | $/yr |
| K_w | opening capex (candidates) | $ |
| CL_w | closing cost (existing) | $ |
| A | capex amortisation years | yr |
| h_w | handling cost | $/t |
| Q_w | throughput capacity (× global and per-site capacity multipliers) | t/yr |
| S_w | storage capacity (optional) | t |
| D | days of cover | days |
| v_p | product value | $/t |
| r | inventory carrying rate | %/yr |
| U_mp, U_m | plant production limits, per product and total | t/yr |
| ℓ_ij | lane road miles: great-circle × circuity, or measured override | mi |
| c_ij | lane cost per ton = (rate × ℓ_ij × (1 + fuel%) + fixed per ton) × freight multiplier | $/t |
| π | unmet-demand penalty | $/t |
| N, B | maximum new warehouses, capital budget | count, $ |
| R, α | service radius and minimum share of demand served within it | mi, % |

## Decision variables

| Variable | Domain | Meaning |
|---|---|---|
| y_w | {0,1} | warehouse w open. Fixed to 1 for must-remain-open or force-open sites, and for existing sites when closing is not allowed. Fixed to 0 for force-closed sites and for candidates excluded by the scenario. |
| x_wcp | [0, d_cp] | outbound tons |
| z_mwp | ≥ 0 | inbound tons |
| u_cp | [0, d_cp] | unmet demand; only created when the scenario allows it |

## Objective

Minimise total annual logistics cost:

```text
min  Σ_{w∈W}  F_w·y_w                         fixed facility cost
   + Σ_{w∈W_C} (K_w / A)·y_w                   annualised capex
   + Σ_{w∈W_E} (CL_w / A)·(1 − y_w)            annualised closing cost
   + Σ_{A_out} (c_wc + h_w + r·v_p·D/365)·x_wcp  outbound freight + handling + inventory carrying
   + Σ_{A_in}  c_mw · z_mwp                    inbound freight
   + Σ π · u_cp                                unmet-demand penalty
```

Inventory carrying uses a days-of-cover model: average inventory at a DC = throughput × D/365, valued at v_p and carried at rate r.

## Constraints

| # | Constraint | Formulation |
|---|---|---|
| 1 | Demand satisfaction | Σ_w x_wcp + u_cp = d_cp  ∀c,p (u omitted when unmet demand is not allowed) |
| 2 | Flow conservation | Σ_m z_mwp = Σ_c x_wcp  ∀w,p |
| 3 | Throughput capacity and activation | Σ_{c,p} x_wcp ≤ Q_w·y_w  ∀w |
| 4 | Storage capacity | (D/365)·Σ_{c,p} x_wcp ≤ S_w·y_w  ∀w with S_w defined |
| 5 | Strong linking (tightens the LP relaxation) | x_wcp ≤ d_cp·y_w  ∀(w,c,p), w with free y_w |
| 6 | Plant capacity | Σ_w z_mwp ≤ U_mp,  Σ_{w,p} z_mwp ≤ U_m |
| 7 | Maximum new warehouses | Σ_{w∈W_C} y_w ≤ N |
| 8 | Capital budget | Σ_{w∈W_C} K_w·y_w ≤ B |
| 9 | Delivery service level | Σ_{ℓ_wc ≤ R} x_wcp ≥ (α/100)·Σ d_cp |
| 10 | Product compatibility and transport restrictions | enforced by arc construction (A_out, A_in) |

## Solver output and optimality

Each run returns and stores:

- the solver status (`OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, …)
- the objective value and best bound, the relative gap |obj − bound| / |obj|, and solve time
- model size: variables, binaries, constraints, arcs

`OPTIMAL` means proven optimal within `relative_mip_gap` (default 1e-4). `FEASIBLE` means the time limit stopped the search first; the UI shows the remaining gap. Infeasible models return no flows and a warning explaining which levers to relax.

After solving, costs are recomputed bottom-up from the flows and reconciled against the solver objective. A warning is raised if they differ.

## Validation (pytest)

- **Hand-computed optima:** a 2-warehouse, 2-region instance with known costs. Opening the candidate costs 550 vs 1,400 for the existing site only, and the tests check the exact objective.
- **Sensitivity:** raising a facility's fixed cost removes it from the solution. Lowering demand changes the decision. Cost rises monotonically with demand. A capacity cut forces an opening. The freight multiplier scales freight cost exactly.
- **Constraints:** unmet-demand trade-off at different penalty levels, infeasibility reporting, maximum new sites, capital budget, capex annualisation, product compatibility, lane restriction, must-remain-open, service level, plant capacity split, flow conservation.
- **Brute force:** on random instances the MILP optimum equals the best of all 2⁴ forced open/closed configurations.

## Known simplifications

- Single-period annual model; no seasonality in capacity (use the Simulation Lab for peak-week operations).
- Plants ship only via DCs (no direct plant-to-customer shipments).
- Distances are great-circle × circuity unless measured lane distances are loaded.
- Truck transit days = miles / 500 + 0.5.
- Linear freight cost (no full-truckload/less-than-truckload breakpoints or minimum charges).
