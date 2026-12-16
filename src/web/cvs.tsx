import { CircleAlert, CircleCheck, Download, Upload } from "lucide-react";
import { useState } from "react";
import { cvLabels, cvUploadLimit, cvVariants, type CvVariant, type Dashboard } from "../shared/domain";
import { api, type Perform, type Refresh } from "./api";
import { Button } from "./ui";

export function CvDownload({ variant, label = "Download CV" }: { variant: CvVariant; label?: string }) {
  return <Button variant="outline" size="small" asChild>
    <a href={`/api/cvs/${variant}`} download aria-label={label}><Download size={15} />{label}</a>
  </Button>;
}

function CvSlot({ variant, available, refresh }: { variant: CvVariant; available: boolean; refresh: Refresh }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function upload(file?: File) {
    if (!file) return;
    setError("");
    if (file.size > cvUploadLimit) {
      setError("Choose a PDF no larger than 10 MB.");
      return;
    }
    setUploading(true);
    try {
      const state = await api<Dashboard>(`/cvs/${variant}`, "PUT", file.slice(0, file.size, "application/pdf"));
      refresh(state);
    } catch (failure) { setError((failure as Error).message); }
    finally { setUploading(false); }
  }

  return <div className="cv-slot" role="group" aria-label={cvLabels[variant]}>
    <h3>{cvLabels[variant]}</h3>
    {available
      ? <p className="cv-state cv-available"><CircleCheck size={15} /> PDF uploaded</p>
      : <p className="cv-state cv-warning"><CircleAlert size={15} /> No PDF uploaded</p>}
    {error && <p className="cv-state cv-warning" role="alert"><CircleAlert size={15} />{error}</p>}
    <div className="button-row cv-actions">
      <label className="button button-outline button-small cv-upload">
        <Upload size={15} />{uploading ? "Uploading…" : available ? "Replace PDF" : "Upload PDF"}
        <input type="file" className="sr-only" accept="application/pdf,.pdf" disabled={uploading}
          aria-label={`Upload ${cvLabels[variant]} CV`} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void upload(file);
          }} />
      </label>
      {available && <CvDownload variant={variant} label="Download" />}
    </div>
  </div>;
}

export function CvSettings({ availableCvs, primaryCv, primaryCvWarning, perform, refresh, busy }: {
  availableCvs: CvVariant[]; primaryCv: CvVariant | null; primaryCvWarning?: string;
  perform: Perform; refresh: Refresh; busy: boolean;
}) {
  const warning = primaryCvWarning ?? (primaryCv && !availableCvs.includes(primaryCv) ? "The primary CV PDF is missing." : undefined);
  return <section className="card settings-card">
    <h2>CV versions</h2>
    <p className="help">Upload the PDF you want to send for each role and language, up to 10 MB per version.</p>
    <div className="field-grid">
      {cvVariants.map((variant) => <CvSlot key={variant} variant={variant} available={availableCvs.includes(variant)} refresh={refresh} />)}
    </div>
    <label>Primary CV<select aria-label="Primary CV" value={primaryCv ?? ""} disabled={busy}
      onChange={(event) => void perform("/settings/primary-cv", "PUT", { variant: event.target.value || null })}>
      <option value="">No primary CV</option>
      {cvVariants.map((variant) => <option key={variant} value={variant} disabled={!availableCvs.includes(variant)}>
        {cvLabels[variant]}{!availableCvs.includes(variant) && " (missing PDF)"}
      </option>)}
    </select></label>
    <p className="help">Codex uses the primary CV’s extracted text when ranking jobs and preparing applications.</p>
    {warning && <p className="cv-state cv-warning" role="alert"><CircleAlert size={15} />{warning}</p>}
  </section>;
}
