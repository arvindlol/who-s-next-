import { createContext, useContext } from 'react'

/** Holds the signed-in user and the auth actions; provided by AuthProvider in auth.jsx. */
export const AuthContext = createContext(null)

/** Current user (`null` when signed out) plus sign-in/up/out, password reset and verification actions. */
export const useAuth = () => useContext(AuthContext)
