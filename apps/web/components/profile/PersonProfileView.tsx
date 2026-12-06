'use client';

import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { personDisplayName, personInitials, type PersonProfile } from '@eps/domain/project-teams';
import { api, ApiError, errorMessage } from '../api';
import { ErrorNotice, Loading } from '../Feedback';
import { Icon, type IconName } from '../Icon';
import { RevealItem, RevealList } from '../motion/Reveal';
import { personPhotoUrl } from '../projects/project-teams';
import './PersonProfileView.css';

/* Someone else's profile, view only (owner 2026-12-06): opened from a face on a project folder. It shows everything the
   person filled in on their own Profile page, contacts included: names, job title, department, location, bio, email and
   phone. Readable when you share an active project or are both on the Everyone team (m53, get_person_profile). Nothing
   here can be changed; your own profile links to the Profile page instead. */

export function PersonProfileView({ principalId }: { principalId: string }) {
  const [profile, setProfile] = useState<PersonProfile | null>(null);
  const [error, setError] = useState<{ missing: boolean; message: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    api<PersonProfile>(`/api/v1/people/${encodeURIComponent(principalId)}/profile`)
      .then(result => { if (current) { setProfile(result.data); setError(null); } })
      .catch(reason => { if (current) setError({ missing: reason instanceof ApiError && reason.status === 404, message: errorMessage(reason) }); });
    return () => { current = false; };
  }, [principalId, refresh]);

  const back = <nav className="person-crumbs" aria-label="Back"><Link className="back-link" href="/projects"><Icon name="chevron-left" />Projects</Link></nav>;
  if (error) return <div className="profile-page person-page">{back}
    {error.missing ? <section className="person-missing" aria-live="polite"><Icon name="user" /><h1>This profile isn’t available</h1>
      <p>You can see the profiles of people who share a project with you.</p></section>
      : <ErrorNotice message={error.message} retry={() => { setError(null); setRefresh(value => value + 1); }} />}
  </div>;
  if (!profile) return <Loading label="Opening profile…" />;
  const name = personDisplayName(profile);
  const photo = personPhotoUrl(profile);
  return <div className="profile-page person-page">
    {back}
    <header className="page-heading"><div><h1>Profile</h1><p>{profile.is_self ? 'This is how your team sees you.' : `${name}’s details, view only.`}</p></div>
      {profile.is_self && <Link className="button button-small" href="/profile"><Icon name="edit" />Edit your profile</Link>}</header>
    <RevealList as="div" className="profile-cards">
      <RevealItem as="div"><section className="profile-hero" aria-label="Photo and name">
        <div className="profile-photo-wrap"><PersonPhoto name={name} url={photo} /></div>
        <div className="profile-hero-who">
          <h2 dir="auto">{name}</h2>
          {profile.full_name && profile.full_name !== name && <p dir="auto">{profile.full_name}</p>}
          {(profile.job_title || profile.department) && <ul className="profile-tags" aria-label="Role">
            {profile.job_title && <li dir="auto">{profile.job_title}</li>}
            {profile.department && <li dir="auto">{profile.department}</li>}
          </ul>}
        </div>
      </section></RevealItem>
      <RevealItem as="div"><Card icon="user" title="About">
        <dl className="profile-facts person-facts">
          <Fact label="Display name" value={profile.display_name} />
          <Fact label="Full name" value={profile.full_name} />
          <Fact label="Job title" value={profile.job_title} />
          <Fact label="Department" value={profile.department} />
        </dl>
      </Card></RevealItem>
      <RevealItem as="div"><Card icon="comment" title="Contact">
        <dl className="profile-facts person-facts">
          <Fact label="Email" value={profile.email} href={profile.email ? `mailto:${profile.email}` : null} />
          <Fact label="Phone" value={profile.phone} href={profile.phone ? `tel:${profile.phone.replace(/[^+0-9]/gu, '')}` : null} />
          <Fact label="Location" value={profile.location} />
        </dl>
      </Card></RevealItem>
      <RevealItem as="div"><Card icon="edit" title="Bio">
        <p className="person-bio" dir="auto">{profile.bio ?? 'Not provided'}</p>
      </Card></RevealItem>
    </RevealList>
  </div>;
}

function PersonPhoto({ name, url }: { name: string; url: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  return <span className="profile-photo person-photo" role="img" aria-label={`Photo of ${name}`}>
    {url && failed !== url ? <img src={url} alt="" width={240} height={240} onError={() => setFailed(url)} />
      : <span className="profile-photo-initials" aria-hidden="true">{personInitials(name)}</span>}
  </span>;
}

function Card({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  const id = useId();
  return <section className="editor-section profile-section" aria-labelledby={id}>
    <div className="section-heading"><span className="section-icon" aria-hidden="true"><Icon name={icon} /></span><div><h2 id={id}>{title}</h2></div></div>
    {children}
  </section>;
}

function Fact({ label, value, href = null }: { label: string; value: string | null; href?: string | null }) {
  return <div><dt>{label}</dt><dd dir="auto">{value ? href ? <a href={href}>{value}</a> : value : <span className="person-empty">Not provided</span>}</dd></div>;
}
