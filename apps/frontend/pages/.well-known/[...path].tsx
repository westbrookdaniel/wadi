/** Anything here that does not exist has to say so, or browsers do not trust the addresses that do. */
export default function Missing() { return null }
// eslint-disable-next-line react-refresh/only-export-components
export const getServerSideProps = () => ({ notFound: true })
