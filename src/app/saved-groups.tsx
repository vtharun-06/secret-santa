"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SavedLink, forgetLink, savedLinks } from "@/lib/client";

/** Groups opened on this device. Without accounts, this is how people find their way back. */
export function SavedGroups() {
  const [links, setLinks] = useState<SavedLink[]>([]);
  useEffect(() => setLinks(savedLinks()), []);
  if (!links.length) return null;
  return (
    <section className="card" data-testid="saved-groups">
      <h2>Your groups on this device</h2>
      <ul className="list">
        {links.map((l) => (
          <li key={l.token} className="row between">
            <div>
              <strong>{l.groupName}</strong>{" "}
              <span className="muted">{l.kind === "admin" ? "· you organise this" : `· you are ${l.personName}`}</span>
            </div>
            <div className="row">
              <Link className="btn small" href={l.kind === "admin" ? `/admin/${l.token}` : `/me/${l.token}`}>
                Open
              </Link>
              <button
                className="btn link small"
                onClick={() => {
                  forgetLink(l.token);
                  setLinks(savedLinks());
                }}
              >
                Forget
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
