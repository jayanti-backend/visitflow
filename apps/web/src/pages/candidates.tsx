import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Candidate, Page } from '@visitflow/contracts';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../lib/app';
import { Button, Card, Empty, ErrorText, Field, Input, Loading, Modal, PageHeader, Table, Td } from '../ui';

export function CandidatesPage() {
  const { can } = useApp();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', currentCompany: '' });
  const list = useQuery({ queryKey: ['candidates', 'list', q], queryFn: () => api.get<Page<Candidate>>('/candidates', { q, limit: 50 }) });
  const create = useMutation({
    mutationFn: () => api.post('/candidates', { fullName: form.fullName, phone: form.phone || null, email: form.email || null, currentCompany: form.currentCompany || null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['candidates'] });
      setOpen(false);
      setForm({ fullName: '', phone: '', email: '', currentCompany: '' });
    },
  });
  return (
    <>
      <PageHeader title="Candidates" actions={can('candidate:write') && <Button onClick={() => setOpen(true)}>+ Add candidate</Button>} />
      <Card>
        <Input placeholder="Search name, phone or email" value={q} onChange={(e) => setQ(e.target.value)} className="mb-3 max-w-sm" />
        {list.isLoading ? (
          <Loading />
        ) : !list.data?.items.length ? (
          <Empty>No candidates.</Empty>
        ) : (
          <Table head={['Name', 'Phone', 'Email', 'Company', 'Added']}>
            {list.data.items.map((c) => (
              <tr key={c.id}>
                <Td className="font-medium">{c.fullName}</Td>
                <Td>{c.phone}</Td>
                <Td>{c.email}</Td>
                <Td>{c.currentCompany}</Td>
                <Td>{new Date(c.createdAt).toLocaleDateString('en-IN')}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Add candidate">
        <div className="space-y-3">
          <Field label="Full name">{(id) => <Input id={id} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />}</Field>
          <Field label="Phone" hint="+919876543210">{(id) => <Input id={id} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />}</Field>
          <Field label="Email">{(id) => <Input id={id} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
          <Field label="Current company">{(id) => <Input id={id} value={form.currentCompany} onChange={(e) => setForm({ ...form, currentCompany: e.target.value })} />}</Field>
          <ErrorText>{create.error ? errorMessage(create.error) : null}</ErrorText>
          <div className="flex justify-end">
            <Button onClick={() => create.mutate()} loading={create.isPending} disabled={form.fullName.length < 2}>
              Save
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
