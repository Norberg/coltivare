import { useEffect, useState } from "react";
import { formatMeters } from "./format";
import { PlantIcon } from "./PlantIcon";
import { PlantSelectOptions } from "./PlantOptions";
import { MixturePicker } from "./MixturePicker";
import {
  defaultPlantIconVariant,
  plantIcons,
  plantIconVariants,
  type PlantIconId,
  type PlantIconVariantId,
} from "./plantAppearance";
import {
  addDays,
  categories,
  eventTypes,
  makeRecord,
  numberValue,
  plantingPlants,
  seedStatuses,
  today,
  type RecordData,
  type SeedStatus,
  type Change,
} from "./domain";
export function Field({
  label,
  value,
  onChange,
  type = "text",
  meters = false,
}: {
  label: string;
  value: string | number | undefined;
  onChange: (v: string) => void;
  type?: string;
  meters?: boolean;
}) {
  const displayed =
    meters && typeof value === "number"
      ? formatMeters(value)
      : String(value ?? "");
  const [text, setText] = useState(displayed);
  useEffect(() => setText(displayed), [displayed]);
  const numeric = typeof value === "number";
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="form-control form-control-sm"
        type={type}
        value={numeric ? text : (value ?? "")}
        inputMode={numeric ? "decimal" : undefined}
        onChange={(e) => {
          setText(e.target.value);
          if (!numeric) onChange(e.target.value);
        }}
        onBlur={() => {
          if (!numeric) return;
          if (meters && text === displayed) return;
          const parsed = numberValue(text);
          const committed =
            meters && text.trim() && Number.isFinite(parsed)
              ? formatMeters(parsed)
              : text;
          setText(committed);
          onChange(committed);
        }}
      />
    </label>
  );
}
export function RecordForm({
  record,
  records,
  save,
  cancel,
  onDirty,
  onDelete,
}: {
  record: RecordData;
  records: RecordData[];
  save: (changes: Change[], map?: boolean) => Promise<void>;
  cancel: () => void;
  onDirty: (v: boolean) => void;
  onDelete?: (record: RecordData) => Promise<void>;
}) {
  const [draft, setDraft] = useState(record);
  const [move, setMove] = useState(false);
  const [moveDate, setMoveDate] = useState(today());
  const [error, setError] = useState("");
  const edit = (values: Partial<RecordData>) => {
    // Preserve older saved polygons when changing dimensions; new shapes are rectangles/ellipses.
    if (
      values.geometry &&
      draft.geometry?.shape === "polygon" &&
      values.geometry.shape === "polygon"
    ) {
      const previous = draft.geometry;
      if (
        values.geometry.width !== previous.width ||
        values.geometry.height !== previous.height
      ) {
        values.geometry.points = previous.points!.map((p) => ({
          x: (p.x * values.geometry!.width) / previous.width,
          y: (p.y * values.geometry!.height) / previous.height,
        }));
      }
    }
    setDraft({ ...draft, ...values });
    onDirty(true);
  };
  const geometry = draft.geometry;
  const placementPlanting =
    draft.kind === "placement"
      ? records.find((r) => r.id === draft.plantingId)
      : undefined;
  const mixedPlanting =
    draft.kind === "planting" && draft.additionalPlants !== undefined;
  const appearanceIcon = draft.icon ?? draft.snapshot?.icon;
  const appearanceVariant =
    draft.icon !== undefined ? draft.iconVariant : draft.snapshot?.iconVariant;
  const appearanceVariants =
    appearanceIcon && appearanceIcon !== "none"
      ? plantIconVariants[appearanceIcon]
      : undefined;
  const field = (label: string, key: "name" | "notes") => (
    <Field
      label={label}
      value={draft[key]}
      onChange={(v) => edit({ [key]: v })}
    />
  );
  const submit = async () => {
    try {
      if (draft.kind === "planting" && !draft.snapshot)
        throw Error("Välj minst en växt i planteringen.");
      let changes: Change[];
      if (move) {
        if (!draft.startDate && !draft.unknownStart)
          throw Error("Startdatum saknas.");
        if (record.startDate && moveDate <= record.startDate)
          throw Error(
            "Flyttdatum måste ligga efter den tidigare placeringens start.",
          );
        if (record.endDate && moveDate >= record.endDate)
          throw Error("Flyttdatum måste ligga inom placeringens period.");
        changes = [
          { before: record, after: { ...record, endDate: moveDate } },
          {
            after: makeRecord("placement", draft.workspaceId, {
              ...draft,
              id: crypto.randomUUID(),
              revision: 0,
              startDate: moveDate,
              unknownStart: false,
            }),
          },
        ];
      } else
        changes = [
          { before: record.revision ? record : undefined, after: draft },
        ];
      await save(
        changes,
        ["object", "plantGrid", "placement", "planting"].includes(record.kind),
      );
      onDirty(false);
      cancel();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <form
      onChangeCapture={() => onDirty(true)}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3>
        {move
          ? "Registrera fysisk flytt"
          : record.revision
            ? "Egenskaper"
            : "Skapa " +
              {
                garden: "trädgård",
                plant: "växt",
                seed: "frö",
                object: "yta",
                plantGrid: "växtrutnät",
                event: "händelse",
                planting: "plantering",
                placement: "placering",
                workspace: "arbetsyta",
              }[record.kind]}
      </h3>
      {draft.kind === "plant" && (
        <p className="hint">
          {draft.defaultPlantKey ? "Standardväxt" : "Egen växt"}
        </p>
      )}
      {field(draft.kind === "seed" ? "Växt / namn" : "Namn", "name")}
      {draft.kind === "seed" && (
        <>
          <Field
            label="Sort"
            value={draft.variety}
            onChange={(v) => edit({ variety: v || undefined })}
          />
          <div className="field-grid">
            <label className="field">
              Status
              <select
                aria-label="Status"
                value={draft.seedStatus || "have"}
                onChange={(e) =>
                  edit({ seedStatus: e.target.value as SeedStatus })
                }
              >
                {(Object.entries(seedStatuses) as [SeedStatus, string][]).map(
                  ([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="field">
              Kopplad växt (valfri)
              <select
                aria-label="Kopplad växt"
                value={draft.plantId || ""}
                onChange={(e) => {
                  const id = e.target.value || undefined;
                  const plant = id
                    ? records.find((r) => r.id === id)
                    : undefined;
                  edit({
                    plantId: id,
                    ...(!draft.name.trim() && plant
                      ? { name: plant.name }
                      : {}),
                  });
                }}
              >
                <option value="">Ingen kopplad växt</option>
                <PlantSelectOptions records={records} />
              </select>
            </label>
          </div>
          <div className="field-grid">
            <Field
              label="Förodling"
              value={draft.preSowTime}
              onChange={(v) => edit({ preSowTime: v || undefined })}
            />
            <Field
              label="Direktsådd"
              value={draft.sowTime}
              onChange={(v) => edit({ sowTime: v || undefined })}
            />
            <Field
              label="Utplantering"
              value={draft.transplantTime}
              onChange={(v) => edit({ transplantTime: v || undefined })}
            />
            <Field
              label="Skörd / blomning"
              value={draft.harvestTime}
              onChange={(v) => edit({ harvestTime: v || undefined })}
            />
          </div>
          <div className="field-grid">
            <Field
              label="Leverantör"
              value={draft.supplier}
              onChange={(v) => edit({ supplier: v || undefined })}
            />
            <Field
              label="Pris (valfri)"
              value={draft.price}
              onChange={(v) => edit({ price: v ? numberValue(v) : undefined })}
            />
          </div>
          <div className="field-grid">
            <Field
              label="Mängd (valfri)"
              value={draft.quantity}
              onChange={(v) =>
                edit({ quantity: v ? numberValue(v) : undefined })
              }
            />
            <Field
              label="Enhet"
              value={draft.unit}
              onChange={(v) => edit({ unit: v || undefined })}
            />
          </div>
          <div className="field-grid">
            <Field
              label="Bäst före"
              value={draft.bestBefore}
              onChange={(v) => edit({ bestBefore: v || undefined })}
            />
            <Field
              label="Länk"
              type="url"
              value={draft.link}
              onChange={(v) => edit({ link: v.trim() || undefined })}
            />
          </div>
        </>
      )}
      {["object", "placement", "plant", "planting"].includes(draft.kind) && (
        <fieldset className="appearance-fields">
          <legend>Utseende på kartan</legend>
          <label className="field">
            Figurfärg
            <input
              type="color"
              aria-label="Figurfärg"
              value={
                draft.color ||
                draft.snapshot?.color ||
                placementPlanting?.color ||
                placementPlanting?.snapshot?.color ||
                (draft.kind === "object" ? "#b8c79b" : "#6b9769")
              }
              onChange={(e) => edit({ color: e.target.value })}
            />
          </label>
          {draft.color && (
            <button type="button" onClick={() => edit({ color: undefined })}>
              Återställ standardfärg
            </button>
          )}
          {["plant", "planting"].includes(draft.kind) && !mixedPlanting && (
            <>
              <p className="hint">
                Välj en växtikon. Nya planteringar får en kopia av växtens färg
                och ikon; befintliga ändras separat.
              </p>
              <div
                className="plant-icon-picker"
                role="group"
                aria-label="Växtikon"
              >
                <button
                  type="button"
                  aria-pressed={
                    (draft.icon ?? draft.snapshot?.icon ?? "none") === "none"
                  }
                  onClick={() => edit({ icon: "none", iconVariant: undefined })}
                >
                  Ingen ikon
                </button>
                {(Object.entries(plantIcons) as [PlantIconId, string][]).map(
                  ([icon, label]) => (
                    <button
                      type="button"
                      key={icon}
                      aria-label={`Ikon: ${label}`}
                      aria-pressed={
                        (draft.icon ?? draft.snapshot?.icon) === icon
                      }
                      onClick={() =>
                        edit({
                          icon,
                          iconVariant: defaultPlantIconVariant(icon),
                        })
                      }
                    >
                      <PlantIcon
                        icon={icon}
                        variant={
                          appearanceIcon === icon
                            ? appearanceVariant || defaultPlantIconVariant(icon)
                            : defaultPlantIconVariant(icon)
                        }
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                    </button>
                  ),
                )}
              </div>
              {appearanceVariants && (
                <label className="field">
                  Färg/variant
                  <select
                    aria-label="Färg/variant för växtikon"
                    value={
                      appearanceVariant ||
                      defaultPlantIconVariant(appearanceIcon as PlantIconId)
                    }
                    onChange={(event) =>
                      edit({
                        icon: appearanceIcon as PlantIconId,
                        iconVariant: event.target.value as PlantIconVariantId,
                      })
                    }
                  >
                    {Object.entries(appearanceVariants).map(
                      ([variant, label]) => (
                        <option key={variant} value={variant}>
                          {label}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              )}
            </>
          )}
        </fieldset>
      )}
      {draft.kind === "garden" && (
        <>
          <Field
            label="Bredd (m)"
            meters
            value={draft.width}
            onChange={(v) => edit({ width: numberValue(v) })}
          />
          <Field
            label="Höjd (m)"
            meters
            value={draft.height}
            onChange={(v) => edit({ height: numberValue(v) })}
          />
        </>
      )}
      {draft.kind === "object" && (
        <>
          <label className="field">
            Kategori
            <select
              className="form-select form-select-sm"
              value={draft.category}
              aria-label="Kategori"
              onChange={(e) => edit({ category: e.target.value })}
            >
              {categories.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!draft.locked}
              onChange={(e) => edit({ locked: e.target.checked })}
            />{" "}
            Lås objekt
          </label>
        </>
      )}
      {draft.kind === "plantGrid" && (
        <fieldset className="plant-grid-fields">
          <legend>Växtrutnät</legend>
          <div className="field-grid">
            {(["columns", "rows"] as const).map((key) => (
              <label className="field" key={key}>
                {key === "columns" ? "Kolumner" : "Rader"}
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={draft[key]}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (!Number.isInteger(next) || next < 1 || next > 20)
                      return;
                    const columns = key === "columns" ? next : draft.columns!;
                    const rows = key === "rows" ? next : draft.rows!;
                    const cellPlantIds = Array<string | null>(
                      columns * rows,
                    ).fill(null);
                    const cellSeedIds = draft.cellSeedIds
                      ? Array<string | null>(columns * rows).fill(null)
                      : undefined;
                    for (let row = 0; row < Math.min(rows, draft.rows!); row++)
                      for (
                        let column = 0;
                        column < Math.min(columns, draft.columns!);
                        column++
                      ) {
                        cellPlantIds[row * columns + column] =
                          draft.cellPlantIds![row * draft.columns! + column];
                        if (cellSeedIds && draft.cellSeedIds)
                          cellSeedIds[row * columns + column] =
                            draft.cellSeedIds[row * draft.columns! + column];
                      }
                    edit({
                      columns,
                      rows,
                      cellPlantIds,
                      ...(cellSeedIds ? { cellSeedIds } : {}),
                    });
                  }}
                />
              </label>
            ))}
          </div>
          <p className="hint">
            Varje cell får samma bredd och höjd. Dra hela rutnätet för att
            flytta eller ändra dess storlek.
          </p>
          <div className="plant-grid-cell-fields">
            {draft.cellPlantIds?.map((plantId, index) => {
              const seedId = draft.cellSeedIds?.[index] || "";
              const seeds = records
                .filter((r) => r.kind === "seed")
                .sort(
                  (a, b) =>
                    a.name.localeCompare(b.name, "sv") ||
                    (a.variety || "").localeCompare(b.variety || "", "sv"),
                );
              const rowNum = Math.floor(index / draft.columns!) + 1;
              const colNum = (index % draft.columns!) + 1;
              return (
                <div key={index}>
                  <label className="field">
                    Rad {rowNum}, kolumn {colNum}
                    <select
                      value={plantId || ""}
                      onChange={(e) => {
                        const cellPlantIds = [...draft.cellPlantIds!];
                        cellPlantIds[index] = e.target.value || null;
                        edit({ cellPlantIds });
                      }}
                    >
                      <option value="">Tom cell</option>
                      <PlantSelectOptions records={records} />
                    </select>
                  </label>
                  {seeds.length > 0 && (
                    <select
                      aria-label={`Frö för rad ${rowNum}, kolumn ${colNum}`}
                      value={seedId}
                      onChange={(e) => {
                        const nextId = e.target.value || null;
                        const cellSeedIds = draft.cellSeedIds
                          ? [...draft.cellSeedIds]
                          : Array<string | null>(
                              draft.columns! * draft.rows!,
                            ).fill(null);
                        cellSeedIds[index] = nextId;
                        const pickedSeed = nextId
                          ? seeds.find((s) => s.id === nextId)
                          : undefined;
                        if (pickedSeed?.plantId && !plantId) {
                          const cellPlantIds = [...draft.cellPlantIds!];
                          cellPlantIds[index] = pickedSeed.plantId;
                          edit({ cellPlantIds, cellSeedIds });
                        } else {
                          edit({ cellSeedIds });
                        }
                      }}
                    >
                      <option value="">Inget kopplat frö</option>
                      {seeds.map((seed) => (
                        <option key={seed.id} value={seed.id}>
                          {seed.name}
                          {seed.variety ? ` – ${seed.variety}` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>
      )}
      {["object", "plantGrid", "placement", "planting"].includes(
        draft.kind,
      ) && (
        <label>
          <input
            type="checkbox"
            aria-label="Visa namn på trädgårdsvyn"
            checked={draft.showName !== false}
            onChange={(e) => edit({ showName: e.target.checked })}
          />{" "}
          Visa namn på trädgårdsvyn
        </label>
      )}
      {geometry && (
        <>
          {draft.kind !== "plantGrid" && (
            <label className="field">
              Form
              <select
                value={geometry.shape}
                aria-label="Form"
                onChange={(e) =>
                  edit({
                    geometry: {
                      ...geometry,
                      shape: e.target.value as typeof geometry.shape,
                      points: undefined,
                    },
                  })
                }
              >
                <option value="rectangle">Rektangel</option>
                <option value="ellipse">Ellips / individ</option>
                {geometry.shape === "polygon" && (
                  <option value="polygon" disabled>
                    Äldre polygon
                  </option>
                )}
              </select>
            </label>
          )}
          <p className="hint">
            {move
              ? "Ny plats från flyttdatum."
              : "Korrigera ritning: ändringen gäller hela den valda perioden."}
          </p>
          <div className="field-grid">
            {(["x", "y", "width", "height", "rotation"] as const).map(
              (key, i) => (
                <Field
                  key={key}
                  label={
                    ["X (m)", "Y (m)", "Bredd (m)", "Höjd (m)", "Rotation (°)"][
                      i
                    ]
                  }
                  value={geometry[key]}
                  meters={key !== "rotation"}
                  onChange={(v) =>
                    edit({ geometry: { ...geometry, [key]: numberValue(v) } })
                  }
                />
              ),
            )}
          </div>
        </>
      )}
      {draft.kind === "placement" && (
        <>
          <label className="field">
            Bunden till yta
            <select
              className="form-select form-select-sm"
              value={draft.objectId || ""}
              aria-label="Bunden till yta"
              onChange={(e) => edit({ objectId: e.target.value || undefined })}
            >
              <option value="">Fritt i trädgården</option>
              {records
                .filter(
                  (r) => r.kind === "object" && r.gardenId === draft.gardenId,
                )
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </label>
          <p className="hint">Bundna koordinater anges relativt ytan.</p>
          <label>
            <input
              type="checkbox"
              checked={!!draft.unknownStart}
              onChange={(e) =>
                edit({
                  unknownStart: e.target.checked,
                  startDate: e.target.checked ? undefined : today(),
                })
              }
            />{" "}
            Befintlig växt – startdatum okänt
          </label>
          {draft.unknownStart && (
            <p className="hint">
              Etableringsdatum saknas; visas även bakåt i tiden.
            </p>
          )}
        </>
      )}
      {["object", "placement"].includes(draft.kind) && (
        <>
          <Field
            label="Visas från"
            type="date"
            value={draft.startDate}
            onChange={(v) =>
              edit({ startDate: v || undefined, unknownStart: false })
            }
          />
          <Field
            label="Sista dagen på platsen"
            type="date"
            value={draft.endDate ? addDays(draft.endDate, -1) : ""}
            onChange={(v) => edit({ endDate: v ? addDays(v, 1) : undefined })}
          />
        </>
      )}
      {draft.kind === "planting" && (
        <>
          <Field
            label="Antal"
            value={draft.count}
            onChange={(v) => edit({ count: numberValue(v) })}
          />
          <label className="field">
            Frö / sort (valfri)
            <select
              aria-label="Frö / sort"
              value={draft.seedId || ""}
              onChange={(e) =>
                edit({ seedId: e.target.value || undefined })
              }
            >
              <option value="">Inget kopplat frö</option>
              {records
                .filter((r) => r.kind === "seed")
                .sort(
                  (a, b) =>
                    a.name.localeCompare(b.name, "sv") ||
                    (a.variety || "").localeCompare(b.variety || "", "sv"),
                )
                .map((seed) => (
                  <option key={seed.id} value={seed.id}>
                    {seed.name}
                    {seed.variety ? ` – ${seed.variety}` : ""}
                    {seed.supplier ? ` (${seed.supplier})` : ""}
                  </option>
                ))}
            </select>
          </label>
          <p>
            Registrerade växter:{" "}
            {plantingPlants(draft)
              .map((plant) => plant.name)
              .join(", ")}
          </p>
          <MixturePicker
            records={records}
            selected={plantingPlants(draft).map((plant) => plant.id)}
            onChange={(ids) => {
              const snapshots = ids.map((id) =>
                structuredClone(
                  plantingPlants(draft).find((plant) => plant.id === id) ||
                    records.find((plant) => plant.id === id)!,
                ),
              );
              const [first, ...others] = snapshots;
              edit({
                plantId: first?.id,
                snapshot: first,
                additionalPlants:
                  mixedPlanting || snapshots.length > 1 ? others : undefined,
              });
            }}
          />
          <p className="hint">
            Antalet gäller hela planteringen. Växterna delar yta och datum.
          </p>
          <details>
            <summary>Sparad katalogögonblicksbild</summary>
            {plantingPlants(draft).map((plant) => (
              <section key={plant.id}>
                <h4>{plant.name}</h4>
                {Object.entries(plant.fields || {}).map(([k, v]) => (
                  <p key={k}>
                    {k}: {v || "Okänt"}
                  </p>
                ))}
              </section>
            ))}
          </details>
        </>
      )}
      {draft.kind === "plant" && (
        <>
          {[
            "Vetenskapligt namn",
            "Sortnamn",
            "Kategori",
            "Livslängd (ettårig/tvåårig/flerårig)",
            "Växtfamilj",
            "Såmetod",
            "Sådjup (cm)",
            "Plantavstånd (cm)",
            "Radavstånd (cm)",
            "Höjd (cm)",
            "Bredd (cm)",
            "Ljusbehov",
            "Jord och vatten",
            "Groning min (dagar)",
            "Groning max (dagar)",
            "Groning räknas från",
            "Skörd min (dagar)",
            "Skörd max (dagar)",
            "Skörd räknas från",
            "Källa",
            "Regional kontext",
          ].map((label) => (
            <Field
              key={label}
              label={label}
              value={draft.fields?.[label]}
              onChange={(v) =>
                edit({ fields: { ...draft.fields, [label]: v } })
              }
            />
          ))}
        </>
      )}
      {draft.kind === "event" && (
        <>
          <label className="field">
            Händelsetyp
            <select
              className="form-select"
              value={draft.eventType}
              aria-label="Händelsetyp"
              onChange={(e) => edit({ eventType: e.target.value })}
            >
              {eventTypes.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <Field
            label="Händelsedatum"
            type="date"
            value={draft.date}
            onChange={(v) => edit({ date: v })}
          />
          <label className="field">
            Gäller
            <select
              className="form-select"
              value={draft.targetId}
              aria-label="Gäller"
              onChange={(e) => edit({ targetId: e.target.value })}
            >
              {records
                .filter(
                  (r) =>
                    r.id === draft.gardenId ||
                    (r.gardenId === draft.gardenId &&
                      ["object", "planting"].includes(r.kind)),
                )
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </label>
          {draft.eventType === "Skörd" && (
            <>
              <Field
                label="Mängd (valfri)"
                value={draft.quantity}
                onChange={(v) =>
                  edit({ quantity: v ? numberValue(v) : undefined })
                }
              />
              <Field
                label="Enhet"
                value={draft.unit}
                onChange={(v) => edit({ unit: v })}
              />
            </>
          )}
        </>
      )}
      <label className="field">
        Anteckningar
        <textarea
          className="form-control"
          value={draft.notes}
          onChange={(e) => edit({ notes: e.target.value })}
        />
      </label>
      {record.kind === "placement" && record.revision > 0 && (
        <>
          <label>
            <input
              type="checkbox"
              checked={move}
              onChange={(e) => setMove(e.target.checked)}
            />{" "}
            Registrera fysisk flytt
          </label>
          {move && (
            <Field
              label="Flyttdatum"
              type="date"
              value={moveDate}
              onChange={setMoveDate}
            />
          )}
        </>
      )}
      {error && (
        <p role="alert" className="alert alert-danger">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="btn btn-primary" type="submit">
          Spara
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary"
          onClick={() => {
            onDirty(false);
            cancel();
          }}
        >
          Avbryt
        </button>
        {record.revision > 0 && record.kind !== "workspace" && onDelete && (
          <button
            type="button"
            className="btn btn-outline-danger"
            onClick={() => void onDelete(record)}
          >
            Ta bort
          </button>
        )}
      </div>
    </form>
  );
}
