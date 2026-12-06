"use client";
// /dashboard — the main flow: add a resume (PDF/text), add a job, pick one of each, match.
// Each panel owns its own loading/empty/error state, so one slow list doesn't block the page.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { BUTTON, Field, TextArea } from "@/components/Field";
import { ScoreBadge } from "@/components/ScoreBadge";
import { Empty, ErrorBox, Loading } from "@/components/States";
import { RequireAuth } from "@/lib/auth";
import {
  useCreateJob,
  useCreateMatch,
  useCreateResume,
  useDeleteJob,
  useDeleteResume,
  useJobs,
  useResumes,
  useTopJobs,
} from "@/lib/queries";

export default function DashboardPage() {
  return (
    <RequireAuth>
      <h1 className="mb-6 text-2xl font-semibold">Dashboard</h1>
      <div className="grid gap-6 md:grid-cols-2">
        <ResumeForm />
        <JobForm />
      </div>
      <MatchPanel />
    </RequireAuth>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={title} className="rounded-lg bg-white p-5 shadow-sm">
      <h2 id={title} className="mb-4 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ResumeForm() {
  const create = useCreateResume();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [formKey, setFormKey] = useState(0); // bump to reset the file input after success

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(
      { title, ...(file ? { file } : { text }) },
      {
        onSuccess: () => {
          setTitle("");
          setText("");
          setFile(null);
          setFormKey((k) => k + 1);
        },
      },
    );
  };
  return (
    <Panel title="Add a resume">
      <form key={formKey} onSubmit={onSubmit} className="space-y-3">
        <Field
          label="Title"
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Field
          label="PDF or .txt file (max 2 MB)"
          type="file"
          accept="application/pdf,text/plain"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        {!file && (
          <TextArea
            label="…or paste the resume text"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {create.isError && <ErrorBox error={create.error} />}
        {create.isSuccess && (
          <p role="status" className="text-sm text-emerald-700">
            Saved “{create.data.title}” with {create.data.skills.length} skills:{" "}
            {create.data.skills.map((s) => s.name).join(", ") || "none found"}.
          </p>
        )}
        <button
          type="submit"
          className={BUTTON}
          disabled={create.isPending || !title || (!file && text.length < 50)}
        >
          {create.isPending ? "Extracting skills…" : "Save resume"}
        </button>
      </form>
    </Panel>
  );
}

function JobForm() {
  const create = useCreateJob();
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(
      { title, description, company: company || undefined },
      {
        onSuccess: () => {
          setTitle("");
          setCompany("");
          setDescription("");
        },
      },
    );
  };
  return (
    <Panel title="Add a job">
      <form onSubmit={onSubmit} className="space-y-3">
        <Field
          label="Job title"
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Field
          label="Company (optional)"
          maxLength={200}
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
        <TextArea
          label="Job description (at least 50 characters)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        {create.isError && <ErrorBox error={create.error} />}
        {create.isSuccess && (
          <p role="status" className="text-sm text-emerald-700">
            Saved “{create.data.title}” with {create.data.skills.length} skills.
          </p>
        )}
        <button
          type="submit"
          className={BUTTON}
          disabled={create.isPending || !title || description.length < 50}
        >
          {create.isPending ? "Extracting skills…" : "Save job"}
        </button>
      </form>
    </Panel>
  );
}

function MatchPanel() {
  const resumes = useResumes();
  const jobs = useJobs();
  const match = useCreateMatch();
  const deleteResume = useDeleteResume();
  const deleteJob = useDeleteJob();
  const router = useRouter();
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const topJobs = useTopJobs(resumeId);

  const onMatch = () => {
    if (!resumeId || !jobId) return;
    match.mutate({ resumeId, jobId }, { onSuccess: (m) => router.push(`/matches/${m.id}`) });
  };

  return (
    <div className="mt-6">
      <Panel title="Match">
        <div className="grid gap-6 md:grid-cols-2">
          <fieldset>
            <legend className="mb-2 font-medium">1. Pick a resume</legend>
            {resumes.isPending && <Loading />}
            {resumes.isError && (
              <ErrorBox error={resumes.error} onRetry={() => resumes.refetch()} />
            )}
            {resumes.data?.items.length === 0 && <Empty>No resumes yet. Add one above.</Empty>}
            <ul className="space-y-1">
              {resumes.data?.items.map((r) => (
                <li key={r.id} className="flex items-center gap-2">
                  <label className="flex flex-1 items-center gap-2">
                    <input
                      type="radio"
                      name="resume"
                      checked={resumeId === r.id}
                      onChange={() => setResumeId(r.id)}
                    />
                    {r.title}{" "}
                    <span className="text-xs text-slate-500">({r.skillCount} skills)</span>
                  </label>
                  <button
                    type="button"
                    aria-label={`Delete resume ${r.title}`}
                    className="text-xs text-slate-500 hover:text-red-700"
                    onClick={() => {
                      if (resumeId === r.id) setResumeId(null);
                      deleteResume.mutate(r.id);
                    }}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>
          <fieldset>
            <legend className="mb-2 font-medium">2. Pick a job</legend>
            {jobs.isPending && <Loading />}
            {jobs.isError && <ErrorBox error={jobs.error} onRetry={() => jobs.refetch()} />}
            {jobs.data?.items.length === 0 && <Empty>No jobs yet. Add one above.</Empty>}
            <ul className="space-y-1">
              {jobs.data?.items.map((j) => (
                <li key={j.id} className="flex items-center gap-2">
                  <label className="flex flex-1 items-center gap-2">
                    <input
                      type="radio"
                      name="job"
                      checked={jobId === j.id}
                      onChange={() => setJobId(j.id)}
                    />
                    {j.title}
                    {j.company && <span className="text-slate-500"> · {j.company}</span>}
                    <span className="text-xs text-slate-500">({j.skillCount} skills)</span>
                  </label>
                  <button
                    type="button"
                    aria-label={`Delete job ${j.title}`}
                    className="text-xs text-slate-500 hover:text-red-700"
                    onClick={() => {
                      if (jobId === j.id) setJobId(null);
                      deleteJob.mutate(j.id);
                    }}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>
        </div>
        {(deleteResume.isError || deleteJob.isError) && (
          <ErrorBox error={deleteResume.error ?? deleteJob.error} />
        )}
        {match.isError && <ErrorBox error={match.error} />}
        <button
          type="button"
          className={`${BUTTON} mt-4`}
          disabled={!resumeId || !jobId || match.isPending}
          onClick={onMatch}
        >
          {match.isPending ? "Scoring…" : "3. Match"}
        </button>

        {resumeId && (
          <div className="mt-6 border-t border-slate-200 pt-4">
            <h3 className="mb-2 font-medium">Your best jobs for this resume</h3>
            {topJobs.isPending && <Loading />}
            {topJobs.isError && (
              <ErrorBox error={topJobs.error} onRetry={() => topJobs.refetch()} />
            )}
            {topJobs.data?.items.length === 0 && (
              <Empty>No job shares a skill with this resume yet.</Empty>
            )}
            {topJobs.data && !topJobs.data.graphAvailable && (
              <p className="mb-2 text-xs text-amber-700">
                Skill graph offline: related skills not counted.
              </p>
            )}
            <ol className="space-y-1">
              {topJobs.data?.items.map((t) => (
                <li key={t.jobId} className="flex items-center gap-3">
                  <ScoreBadge score={t.score} />
                  <button
                    type="button"
                    className="text-indigo-700 underline"
                    onClick={() => setJobId(t.jobId)}
                  >
                    {t.title}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Panel>
      <p className="mt-4 text-sm">
        <Link href="/history" className="text-indigo-700 underline">
          See all past matches →
        </Link>
      </p>
    </div>
  );
}
