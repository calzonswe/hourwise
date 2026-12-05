import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Disclosure } from './Disclosure'

test('toggles open and closed, and can be clicked again mid-way', async () => {
  render(<Disclosure label="What does this mean?">Explanation</Disclosure>)
  const button = screen.getByRole('button', { name: 'What does this mean?' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  const panel = document.getElementById(button.getAttribute('aria-controls') ?? '')
  expect(panel).not.toBeNull()
  expect(button.getAttribute('aria-controls')).toBe(panel!.id)
  expect(panel).toHaveAttribute('inert')
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(panel).not.toHaveAttribute('inert')
  expect(screen.getByText('Explanation')).toBeVisible()
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(panel).toHaveAttribute('inert')
})
