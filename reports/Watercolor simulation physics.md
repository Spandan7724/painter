# Simulate watercolor by tracking water separately

Start with **one pigment, one drop and flat paper**. Track water on the surface separately from water absorbed into the sheet. In a controlled experiment, identical water loads produced very different stain diameters depending on where the water sat ([González-Gutiérrez et al., Fig. 6](https://arxiv.org/pdf/1909.09098#page=26)). Build a small grid model that conserves water and pigment, then test whether it predicts that difference without retuning. Start with grayscale deposits so color adjustments cannot hide transport errors. Add brush strokes and transparent layers once the drop test passes.

## Equal water loads produced unequal stains

**Measured behavior.** At 25 °C and 0.0306 g of water per cm², the plotted stain diameters relative to the study’s reference diameter were roughly **12–13 for pooled water, 5–8 for glossy paper and 1–3 for matte-damp paper**. These are approximate readings from the red points, not universal targets. On matte-damp paper, fine pigment sometimes branched beyond a ring while coarse pigment stayed compact. On dry paper, the perimeter could stop moving while pigment continued accumulating at the edge ([González-Gutiérrez et al., Figs. 4–6](https://arxiv.org/pdf/1909.09098#page=24)). A simulator needs to distinguish the motion of the stain boundary from redistribution inside it.

## A two-store grid can test the physics

**Proposed model.** Give each square cell a surface depth `h`, absorbed water expressed as equivalent depth `s`, suspended pigment mass `m` and deposited mass `d`. Initialize the drop from its observed footprint just after impact. Allow surface flow where the drop has touched, a water film exists or pore saturation exceeds a fitted threshold. This simplifies the shallow-water and capillary layers of [Curtis et al. (§4)](https://grail.cs.washington.edu/wp-content/uploads/2015/08/curtis-1997-cgw.pdf#page=4). It omits momentum; revisit a [thin-film solver](https://eliemichel.github.io/dripping-thin-films/documents/herson26dripping_thin_films.pdf) if tilted-paper drips become a priority.

For each open face between four neighboring cells, propose a transfer from higher to lower surface depth of `q = D Δt (hᵢ − hⱼ) / Δx²`. Here `D` is a fitted leveling rate, not a measured fluid constant. Use old values for all transfers and keep `D Δt / Δx² < 1/4` for this stencil. Scale each donor’s total outflow to at most `hᵢ`. **Move `mᵢ q / hᵢ` of pigment with each accepted transfer**, skipping dry donors. Subtract and add identical amounts in a second buffer; never repair negative depths by clipping them afterward ([Herson et al., §4.3](https://eliemichel.github.io/dripping-thin-films/documents/herson26dripping_thin_films.pdf)).

Transfer surface water into available pore space, spread absorbed water more slowly and evaporate water only. Test faster evaporation along a stationary rim: the resulting shallow edge should draw in pigmented water. Move residual `m` into `d` when the film disappears. **Edge evaporation and wetting thresholds are hypotheses**, not observations of the mechanism. Check that all stores remain nonnegative, total water plus evaporation balances input, and total `m + d` stays constant after the drop lands. Halve the timestep and compare the stain again.

## First experiment: predict a glossy stain without fitting it

Use **75 mm square sheets of one cold-press paper and 50 µL drops** from one stirred Permanent Rose batch, adapting the [published protocol](https://arxiv.org/pdf/1909.09098#page=13). Weigh each sheet dry. On blank sheets, log mass and photograph reflections under fixed angled light as the paper dries. Use those records to estimate evaporation and distinguish puddles, broken gloss and matte dampness. Record loss of gloss and stable mass separately.

Prepare five fresh sheets per state. Vary soaking and surface water addition to reach a common excess mass just before dispensing; the published loading corresponds to **1.72 g per sheet**. Confirm the state at the drop site by reflection. If the three states cannot be matched by mass, report the difference rather than attributing it all to surface wetness. Include dry controls. Keep release height, lighting and camera scale fixed. Film from above and measure spread diameter over time, then photograph the dry rim and measure its width and darkness relative to the center.

Fit flow and deposition on dry, pooled and matte-damp trials. **Reserve glossy trials for prediction** using the same rates and a predeclared mapping from reflection to initial surface water. Compare against a baseline that tracks total water alone. Require the correct spread ordering and a predicted glossy diameter and rim width within the observed replicate ranges. If spread matches but the rim fails, investigate pigment capture and edge drying before changing the flow rate.

## Mix wet pigments but preserve dry layers

Once transport works, repeat with Ultramarine to test pigment-specific deposition. For color, use finite-thickness Kubelka–Munk rendering: average absorption and scattering coefficients by pigment loading within a wash, retain total thickness, then composite dry washes over paper in application order ([Curtis et al., §5](https://grail.cs.washington.edu/wp-content/uploads/2015/08/curtis-1997-cgw.pdf#page=6)). Treat RGB coefficients as presets until checked against swatches. Compare a premixed pair with both dry layering orders at equal pigment loads. Initially assume dry paint stays fixed; lifting needs a separate rewetting test.

## Conclusion

The decisive next test is a wet stroke crossing a partly dried wash. If the drop-calibrated model predicts where fresh water pushes pigment into a new rim without a special brush rule, keep the simple solver. If it fails, use the recorded water front and pigment front to determine whether the missing behavior is paper wetting or pigment release.