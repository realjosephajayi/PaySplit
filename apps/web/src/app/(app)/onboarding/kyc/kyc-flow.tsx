"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { CheckIcon } from "@/components/icons";
import { StatusPill, buttonClass, inputClass } from "@/components/ui";
import { StepHeading } from "../kyc-frame";
import { api } from "@/lib/client-api";

interface KycState {
  status: string;
  idType: "bvn" | "nin" | null;
  idMasked: string | null;
  identityStatus: "not_started" | "passed" | "failed";
  livenessStatus: "not_started" | "passed" | "failed";
  livenessAttemptsLeft: number;
  message: string | null;
}

export function KycFlow({ initial }: { initial: KycState }) {
  const [state, setState] = useState(initial);
  const [account, setAccount] = useState<{ status: string; accountNumber: string | null; bankName: string | null; failureReason: string | null } | null>(null);
  const router = useRouter();

  if (state.status === "approved") {
    return (
      <div role="status" className="m-auto flex max-w-sm flex-col items-center gap-3 py-6 text-center">
        <span aria-hidden="true" className="flex size-20 items-center justify-center rounded-full bg-primary-850 text-white ring-8 ring-primary-50">
          <CheckIcon size={40} strokeWidth={2.5} />
        </span>
        <p className="text-xl font-medium text-gray-850">Identity Approved</p>
        <p className="text-sm text-gray-800">Your identity number and liveness check have been approved by the provider. You can now activate split rules and receive your salary.</p>
        {account?.status === "active" ? (
          <p className="text-sm text-gray-800">
            Your salary account is ready: <strong>{account.accountNumber}</strong> at {account.bankName}.
          </p>
        ) : account ? (
          <p className="text-sm text-gray-800">We could not create your salary account yet{account.failureReason ? `: ${account.failureReason}` : ""}. Retry from the dashboard.</p>
        ) : null}
        <button type="button" className={`${buttonClass.primary} mt-2 h-12 w-full`} onClick={() => router.push("/dashboard")}>
          Continue to Setup Checklist
        </button>
      </div>
    );
  }
  if (state.status === "pending_review") {
    return (
      <>
        <StepHeading title="Verification in review">We will email you when it is done.</StepHeading>
        <p role="status" className="rounded-xl border border-primary-200 bg-primary-50 p-4 text-primary-850">
          Your verification is with our team for review. Money movement unlocks once it is approved.
        </p>
      </>
    );
  }

  const identityDone = state.identityStatus === "passed";
  return (
    <div className="flex flex-1 flex-col gap-6">
      {!identityDone ? (
        <IdentityStep
          state={state}
          onDone={(next) => {
            setState(next);
            router.refresh();
          }}
        />
      ) : (
        <>
          <StepHeading title="Biometric Liveness Verification">Ensure you are in good lighting. Look directly into the camera frame.</StepHeading>
          <p className="-mt-4 flex flex-wrap items-center gap-2 text-sm text-gray-800">
            <StatusPill status={state.status} />
            {state.idType?.toUpperCase()} {state.idMasked} verified.
            <button type="button" className="font-medium text-primary-700 underline" onClick={() => setState({ ...state, identityStatus: "not_started" })}>
              Use a different number
            </button>
          </p>
          <LivenessStep
            state={state}
            onDone={(next, acct) => {
              setState(next);
              setAccount(acct);
              router.refresh();
            }}
          />
        </>
      )}
    </div>
  );
}

function IdentityStep({ state, onDone }: { state: KycState; onDone: (s: KycState) => void }) {
  const [idType, setIdType] = useState<"bvn" | "nin">(state.idType ?? "nin");
  const [idNumber, setIdNumber] = useState("");
  const [error, setError] = useState<string | null>(state.identityStatus === "failed" ? state.message : null);
  const [busy, setBusy] = useState(false);
  const fieldId = useId();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!/^\d{11}$/.test(idNumber)) return setError(`Enter your 11-digit ${idType.toUpperCase()}.`);
    setBusy(true);
    setError(null);
    const result = await api<KycState>("/kyc/identity", { body: { idType, idNumber } });
    setBusy(false);
    if (!result.ok) return setError(result.error.message);
    if (result.data.identityStatus !== "passed") setError(result.data.message ?? "We could not verify that number.");
    onDone(result.data);
  }

  const label = idType === "nin" ? "NIN" : "BVN";
  return (
    <form onSubmit={submit} noValidate className="flex flex-1 flex-col gap-5">
      <StepHeading title="Select Verification Region">Provide government identification credentials corresponding to your country.</StepHeading>
      <fieldset className="-mt-2 grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">Verification region</legend>
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-gray-850 p-3.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-500">
          <span className="flex flex-col">
            <span className="text-sm font-medium text-gray-850">Nigeria Identity</span>
            <span className="text-sm text-gray-700">BVN + NIN</span>
          </span>
          <input type="radio" name="region" defaultChecked className="size-5 accent-gray-850" />
        </label>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-gray-150 p-3.5 text-gray-700">
          <span className="flex flex-col">
            <span className="text-sm font-medium">International ID</span>
            <span className="text-sm">Passport / Driver&apos;s License (not available yet)</span>
          </span>
          <input type="radio" name="region" disabled className="size-5" />
        </label>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium text-gray-800">
          Select Identity Verification Method<span aria-hidden="true"> *</span>
        </legend>
        <div className="flex w-fit flex-wrap rounded-xl bg-gray-50 p-1">
          {(["bvn", "nin"] as const).map((type) => (
            <label
              key={type}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-500 ${idType === type ? "bg-gray-150 font-medium text-gray-850" : "text-gray-700"}`}
            >
              <input
                type="radio"
                name="idType"
                value={type}
                checked={idType === type}
                onChange={() => {
                  // A NIN and a BVN are different numbers: start fresh when the type changes.
                  setIdType(type);
                  setIdNumber("");
                  setError(null);
                }}
                className="sr-only"
              />
              {type === "bvn" ? "Bank Verification Number (BVN)" : "National ID (NIN)"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className="sr-only">
          {idType === "nin" ? "National Identification Number (NIN)" : "Bank Verification Number (BVN)"}
        </label>
        <input
          id={fieldId}
          inputMode="numeric"
          autoComplete="off"
          maxLength={11}
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value.replace(/\D/g, ""))}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${fieldId}-hint${error ? ` ${fieldId}-error` : ""}`}
          placeholder={idType === "bvn" ? "e.g. 22234918239" : "e.g. 70123456789"}
          className={inputClass}
        />
        <p id={`${fieldId}-hint`} className="text-sm text-gray-700">
          {idType === "bvn" ? "Dial *565*0# on your registered mobile number to check your BVN. " : ""}11 digits. Your number is encrypted and only the last four digits are ever shown. Sandbox test numbers: NIN 70123456789, BVN
          22222222222.
        </p>
        {error ? (
          <p id={`${fieldId}-error`} role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        ) : null}
      </div>
      <div className="mt-auto pt-6">
        <button type="submit" className={`${buttonClass.primary} h-12 w-full`} disabled={busy}>
          {busy ? "Checking…" : `Verify ${label}`}
        </button>
      </div>
    </form>
  );
}

type Account = { status: string; accountNumber: string | null; bankName: string | null; failureReason: string | null } | null;

/**
 * A courtesy check before upload: refuses a photo that is almost black or one
 * flat colour, as from a covered camera. It runs in the browser only, so it is
 * not a security control: the liveness and face-match checks on the server
 * decide. It matters most in Dojah's sandbox, which approves any image.
 */
async function looksBlank(dataUrl: string): Promise<boolean> {
  const img = new Image();
  img.src = dataUrl;
  try {
    await img.decode();
  } catch {
    return false;
  }
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  let sum = 0;
  let sumOfSquares = 0;
  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
    sum += luma;
    sumOfSquares += luma * luma;
  }
  const pixels = size * size;
  const mean = sum / pixels;
  const spread = Math.sqrt(Math.max(0, sumOfSquares / pixels - mean * mean));
  return mean < 20 || spread < 8;
}

function LivenessStep({ state, onDone }: { state: KycState; onDone: (s: KycState, account: Account) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(state.livenessStatus === "failed" ? state.message : null);
  const [busy, setBusy] = useState(false);

  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  async function startCamera() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false });
      streamRef.current = stream;
      setCameraOn(true);
      requestAnimationFrame(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      });
    } catch {
      setError("We could not use your camera. Allow camera access in your browser, or upload a selfie below.");
    }
  }

  function takeShot() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const scale = Math.min(1, 720 / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL("image/jpeg", 0.85));
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setCameraOn(false);
  }

  function fromFile(file: File | undefined) {
    if (!file) return;
    if (!/^image\/(jpeg|png)$/.test(file.type)) return setError("Upload a JPEG or PNG photo.");
    const reader = new FileReader();
    reader.onload = () => setPhoto(typeof reader.result === "string" ? reader.result : null);
    reader.readAsDataURL(file);
  }

  async function submit() {
    if (!photo) return;
    setError(null);
    if (await looksBlank(photo)) {
      setPhoto(null);
      return setError("We can't see you. Uncover your camera, face it in good light and try again.");
    }
    setBusy(true);
    const result = await api<{ kyc: KycState; salaryAccount: Account }>("/kyc/liveness", { body: { selfie: photo } });
    setBusy(false);
    if (!result.ok) return setError(result.error.message);
    if (result.data.kyc.status !== "approved") {
      setError(result.data.kyc.message ?? "The check did not pass. Try again.");
      setPhoto(null);
    }
    onDone(result.data.kyc, result.data.salaryAccount);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="relative flex aspect-[16/7] min-h-60 items-center justify-center overflow-hidden rounded-2xl bg-gray-50">
        {cameraOn ? (
          <div className="relative aspect-square h-[85%] overflow-hidden rounded-full ring-4 ring-success">
            {/* Live camera preview; no audio track, so no captions are needed. */}
            <video ref={videoRef} autoPlay playsInline muted aria-label="Camera preview" className="h-full w-full -scale-x-100 object-cover" />
          </div>
        ) : photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- a local data URL, not an optimisable asset
          <img src={photo} alt="Your selfie, ready to submit" className="aspect-square h-[85%] rounded-full object-cover ring-4 ring-success" />
        ) : (
          <div aria-hidden="true" className="flex aspect-square h-[85%] items-center justify-center rounded-full border-4 border-dashed border-gray-300 text-gray-400">
            <svg viewBox="0 0 24 24" className="size-1/3" fill="none" stroke="currentColor" strokeWidth="1.2">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21a8 8 0 0 1 16 0" />
            </svg>
          </div>
        )}
      </div>
      <p className="text-center text-sm font-medium text-gray-850">Position your face inside the oval</p>
      <ul className="list-disc pl-5 text-sm text-gray-700">
        <li>Face the camera in good light, with nothing covering your face.</li>
        <li>Use a live photo, not a picture of a photo or screen.</li>
        <li>{state.livenessAttemptsLeft} attempts left.</li>
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row">
        {!cameraOn && !photo ? (
          <button type="button" className={`${buttonClass.primary} h-12 flex-1`} onClick={startCamera}>
            Start camera
          </button>
        ) : null}
        {cameraOn ? (
          <button type="button" className={`${buttonClass.primary} h-12 flex-1`} onClick={takeShot}>
            Take shot
          </button>
        ) : null}
        {photo ? (
          <>
            <button type="button" className={`${buttonClass.secondary} h-12 flex-1`} onClick={() => setPhoto(null)} disabled={busy}>
              Retake
            </button>
            <button type="button" className={`${buttonClass.primary} h-12 flex-1`} onClick={submit} disabled={busy}>
              {busy ? "Checking…" : "Submit selfie"}
            </button>
          </>
        ) : null}
      </div>
      {!cameraOn && !photo ? (
        <label className="flex flex-col gap-1.5 text-sm text-gray-800">
          No camera? Upload a selfie instead
          <input type="file" accept="image/jpeg,image/png" capture="user" onChange={(e) => fromFile(e.target.files?.[0])} className="text-sm" />
        </label>
      ) : null}
    </div>
  );
}
