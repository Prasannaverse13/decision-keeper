import React, { useState } from 'react';
import {
  Button,
  ErrorMessage,
  Form,
  FormFooter,
  FormSection,
  HelperMessage,
  Label,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RequiredAsterisk,
  Stack,
  TextArea,
  Textfield,
  useForm,
} from '@forge/react';
import { call } from './ui';
import type { Decision } from '../../core/types';

interface Values {
  title: string;
  rationale: string;
  alternatives: string;
  tags: string;
  sourceUrl: string;
}

interface Result {
  decision: Decision;
  superseded?: Decision;
  duplicateOf?: Decision;
}

export function RecordDecisionModal({ isOpen, onClose, onSaved, initialTitle = '' }: { isOpen: boolean; onClose: () => void; onSaved: (r: Result) => void; initialTitle?: string }) {
  const { handleSubmit, register, getFieldId, formState } = useForm<Values>({ defaultValues: { title: initialTitle, rationale: '', alternatives: '', tags: '', sourceUrl: '' } });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (v: Values) => {
    setSaving(true);
    setError(undefined);
    const res = await call<Result>('recordDecision', { ...v });
    setSaving(false);
    if (res.error || !res.data) {
      setError(res.error || 'Could not save the decision');
      return;
    }
    onSaved(res.data);
    onClose();
  };

  return (
    <ModalTransition>
      {isOpen && (
        <Modal onClose={onClose} width="medium">
          <Form onSubmit={handleSubmit(submit)}>
            <ModalHeader>
              <ModalTitle>Record a decision</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <FormSection>
                <Stack space="space.150">
                  <Stack space="space.050">
                    <Label labelFor={getFieldId('title')}>
                      Decision <RequiredAsterisk />
                    </Label>
                    <Textfield {...register('title', { required: true, minLength: 4 })} placeholder="Use Postgres instead of MongoDB" />
                    {formState.errors.title ? <ErrorMessage>Name the choice in a few words.</ErrorMessage> : <HelperMessage>Short and specific. This is what people will search for.</HelperMessage>}
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor={getFieldId('rationale')}>Why</Label>
                    <TextArea {...register('rationale')} placeholder="We need transactions across orders and payments." />
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor={getFieldId('alternatives')}>Rejected options</Label>
                    <Textfield {...register('alternatives')} placeholder="MongoDB, DynamoDB" />
                    <HelperMessage>Comma separated. Drift checks flag new work that brings these back.</HelperMessage>
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor={getFieldId('tags')}>Tags</Label>
                    <Textfield {...register('tags')} placeholder="database" />
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor={getFieldId('sourceUrl')}>Source link</Label>
                    <Textfield {...register('sourceUrl')} placeholder="Defaults to this page or work item" />
                  </Stack>
                  {error ? <ErrorMessage>{error}</ErrorMessage> : null}
                </Stack>
              </FormSection>
            </ModalBody>
            <ModalFooter>
              <FormFooter>
                <Button appearance="subtle" onClick={onClose}>
                  Cancel
                </Button>
                <Button appearance="primary" type="submit" isDisabled={saving}>
                  {saving ? 'Saving…' : 'Save decision'}
                </Button>
              </FormFooter>
            </ModalFooter>
          </Form>
        </Modal>
      )}
    </ModalTransition>
  );
}
