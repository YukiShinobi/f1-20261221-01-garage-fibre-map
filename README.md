# Garage fibre map

**Which two timing receivers should the pit wall rely on before first practice?** On the synthetic capture, two pairs each deliver six of seven packets on time. The first pair in the delivery ranking shares a feeder. Losing it drops both copies of every packet.

Open [index.html](index.html) **from a local checkout** in a modern browser. The rehearsal reads local files only. It needs no server, build step or account.

| Pair | Normal misses | With F01 down | Worst single outage |
| --- | ---: | ---: | ---: |
| Garage + wall | 1 | 4 | 4 |
| Factory + wall | 3 | 4 | 4 |
| Factory + garage | 1 | 7 | 7 |

Seven packets were due at a 100 µs budget. Lower counts are better. The exercise holds the packet history fixed and removes all deliveries on affected paths. It does not predict future losses.

## Walk through one handover

1. Select **arrival**. F03 and F04 occupy each other's switch ports. Review them together. F05 is missing. The feed through the passive panel measures 1.40 + 0.30 + 1.55 = 3.25 dB against 3.00 dB allowed. The app withholds a pair recommendation.
2. Select **repatch**. The new F02 reading leaves 0.650 dB spare. All three planned routes pass. Click **F01** to lose the northern feeder. The wall still gets three packets on time. The factory and garage get none. Select **No outage** to restore the baseline.
3. Find packet **2**. The wall saw it late. Only the factory lacked it at the end. A failed factory lead, tray or receiver could each fit the absence. Packet **0** is missing everywhere, beyond the scope of any single downstream failure in this plan.
4. **Save audit** downloads the selected scan's checks, changes from the previous scan, affected receivers and any applicable packet analysis. Keep it with the original input bundle. The download is a result, not an import file.

**Interview walkthrough.** Explain why equal historical delivery leaves a choice unresolved. Trace both paths back to the same physical feeder. Then show how choosing the independent wall route cuts the worst miss count from seven to four without sacrificing normal delivery. Be ready to explain why an exact outage signature cannot prove a cause.

## Three independent questions

- [fibre.js](fibre.js) builds paths backwards from receivers to a single source. Each socket can belong to one lead. Either scan orientation is valid. The review groups conflicting tags by connected components of occupied ports. It never assumes a crossed lead will carry the intended service.
- Optical loss adds across a passive panel. Each active output starts a fresh span. Zero margin passes. Unknown loss, an unplanned lead, an unmatched socket or a negative margin holds the review. An outage in the diagram shows planned dependencies even while a scan is held.
- [evidence.js](evidence.js) reads the [multicast loss report](https://github.com/YukiShinobi/f1-20261221-17-multicast-loss-map/tree/069dae2042cbc119cb56238184883696d569583f). It checks receiver names, wrapped ranges, totals and the presence of input hashes. It separates an absent packet from a late one. It recomputes pair scores from deadline ranges, then minimises worst misses, normal misses and finally receiver names in order. A shared failure loses both copies. Otherwise the worst case leaves only the weaker receiver. Each receiver device is itself a possible failure.

## Bring a permitted wiring survey

Use **Open local JSON** with a UTF-8 bundle of up to 8 MB. To get an editable example, run the following from this directory with Node 22 or newer.

```sh
mkdir -p local
node -p "JSON.stringify(require('./example.js'), null, 2)" > local/rehearsal.json
```

| Field | Contract |
| --- | --- |
| `plan` | Unique revision `id`, 2–16 distinct `receivers`, `passive_mdb` mapping panel names to insertion loss, and up to 256 `leads`. Names use 1–32 ASCII letters, digits, underscores or hyphens, starting with a letter or digit. Reserve `feed` for the source. |
| Lead | Unique `tag`, directed `from` and `to` as device.port, shared physical `tray` ID and `budget_mdb` on active outputs only. Each non-source device has one input. A passive panel has one exit. Each leaf must be a receiver. |
| `scans` | 1–20 full snapshots in survey order. Each has a distinct `id`, the revision in `plan` and up to 512 `readings` of `[tag, socketA, socketB, loss_mdb]`. Omit an unobserved lead. Use null for an observed lead without a measurement. All optical quantities are integers from 0 to 1,000,000 in thousandths of a dB. Include any engineering reserve in the allowable loss. |
| Optional `capture` and `capture_scan` | Omit both for wiring alone. Otherwise supply the loss tool's JSON object and the ID of one passing scan. Use matching receiver file stems, one clock, at least one due packet and modulus 2–65536. Choose a capture from that physical configuration. The app cannot authenticate that association. |

In the sibling loss project, run `python3 loss.py sender.csv wall.csv garage.csv factory.csv --budget-us 100` to reproduce the embedded capture. To experiment with incomplete evidence, add `--at-us 600`. Packet 2 is then still absent at the wall. The inferred missing set changes when the late copy arrives. A snapshot cannot certify permanent loss.

## Evidence and boundaries

```sh
node --test fibre.test.js
node check_capture.cjs ../f1-20261221-17-multicast-loss-map
```

The first command runs 14 behaviour tests. The second needs a trusted checkout of the linked revision and Python 3.10+. It verifies the bundled loss report, then compares 20 reports against direct receipt checks across 3 pairs and 15 outage states, including normal operation. All 900 comparisons agreed locally. The [browser check](check_browser.cjs) uses Playwright with Chrome in [Actions](.github/workflows/fibre.yml).

This AI-assisted student prototype uses invented wiring, optical readings and timing logs. It models one downstream lead, tray or device outage at a time with instantaneous first-copy selection. Source failures, common power loss, forwarding rules, simultaneous faults and switching delay are outside the model. No live infrastructure is inspected or changed. Keep authorised private records and audit exports under the ignored `local/` directory. The [public motorsport demo](https://yuki-motorsport-lab.vercel.app/) covers other portfolio work. This rehearsal runs locally.
