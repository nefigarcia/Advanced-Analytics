# Warehouse simulation and demand forecasting models

## Discrete-event warehouse simulation (SimPy)

Implementation: `backend/app/simulation/warehouse.py` (model) and `runner.py` (replications and statistics). Time unit: minutes.

### Entities and processes

| Process | Logic |
|---|---|
| Inbound truck | Poisson arrival inside the daily operating window → queue for a **dock door** → setup time → request a **forklift** → unload (pallets × min/pallet) → release forklift and dock |
| Outbound order | Poisson arrival → queue for a **picker** → pick (lines × min/line) → staged → queue for **dock** and **forklift** → load (pallets × min/pallet) → dispatch. One order = one outbound truck (B2B distributor deliveries). |
| Forklift failure | Each forklift fails after an Exp(MTBF) calendar interval, is seized at top priority once its current task ends (non-preemptive), and is repaired for Exp(MTTR) |
| Sampler | Hourly snapshot of queues and resources for the time-series chart (replication 1) |

Task times are Gamma-distributed with mean = the configured value and the configured coefficient of variation. Pallets per truck/order and lines per order are Poisson (minimum 1). Arrivals happen only within `operating_hours_per_day`; work in progress may continue past the window (overtime).

### Metrics (all event-derived, after warm-up)

- **Per entity:** dock wait, truck turnaround, share of trucks within the turnaround target, pick wait, load wait, order cycle time (mean and P95), order SLA attainment (orders still open count as misses), throughput in pallets/day.
- **Time-weighted state averages:** dock, forklift (working time only) and picker utilisation, forklift availability, average and maximum queue lengths. These are integrated exactly on every state change, not sampled.
- **Reliability:** breakdown count and downtime hours.

### Replications and confidence intervals

Replication *i* uses seed `base_seed + i × 7919`, so streams are independent. For each metric: mean, sample standard deviation, min/max, and a t-interval `mean ± t_{(1+c)/2, n−1} · s/√n`. The bottleneck is the resource with the highest mean utilisation. Warnings are raised above 85% utilisation, for growing backlog, and for fewer than 5 replications.

### Validation (pytest)

- The same seed gives bit-identical metrics; different seeds differ.
- The confidence interval brackets the mean.
- More dock doors reduce dock waits.
- Disabling breakdowns gives 100% availability.
- Pallet throughput matches arrival rate × pallets/truck within 15%.
- Utilisation stays within [0, 100].

### Linking to optimization

The Simulation Lab can derive arrival rates from an optimized DC's annual throughput: inbound trucks/day = throughput ÷ 260 days ÷ (pallets/truck × 0.8 t/pallet), and orders/day are derived the same way. This lets you stress-test the dock and labour plan behind a network decision.

## Demand forecasting

Implementation: `backend/app/forecasting/engine.py`.

| Method | Description |
|---|---|
| Seasonal naive | ŷ_{t+h} = y_{t+h−12k}; baseline |
| Holt-Winters | additive trend, multiplicative seasonality (additive if any month is zero), maximum-likelihood fit (statsmodels) |
| Holt-Winters damped | as above with a damped trend |
| Naive mean | fallback for histories under 12 months |

- **Selection ("auto"):** rolling-origin time-based validation. For each fold (origins 3 months apart) the model is trained only on data before the origin and scored on the next `holdout_months`. Each series uses the method with the lowest pooled WAPE; ties go to the simpler method. MAPE, WAPE, RMSE and bias are reported per method and pooled across series.
- **Intervals:** quantiles of 400 simulated future paths per series. The aggregate interval sums paths across series and assumes independent errors, as stated in the UI.
- **Growth scenario:** the forecast for month h is multiplied by (1 + g)^(h/12), on top of the statistical trend.
- **Seasonality:** a multiplicative index of total demand (ratio to the centred 12-month moving average) is reported.
- **Use in optimization:** a region × product forecast run can be selected as a scenario's demand basis. The next 12 months are summed per region × SKU; shorter horizons are annualised with a warning.
- **Performance:** series are fitted in parallel processes (`FORECAST_WORKERS`, default min(CPU, 4)) with single-threaded BLAS. 185 series take about 20 s in the container, versus about 150 s before tuning.

Validation tests (pytest) cover seasonal-pattern recovery (<10% MAPE on a held-out year), interval coverage and widening, the growth-scenario factor, reproducibility, parallel = serial output, short-history fallback, and aggregation.
