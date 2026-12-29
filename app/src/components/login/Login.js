import { Box, Button, Typography } from "@mui/material";
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  useGetAuthParamsQuery,
  useStartLoginMutation,
} from "../../api/gram/auth";
import Loading from "../loading";
import "./Login.css";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { EmailForm } from "./EmailForm";

export function Login() {
  const {
    data: authParams,
    isLoading,
    isError,
    isSuccess,
  } = useGetAuthParamsQuery();

  const [form, setForm] = useState(null);

  const [startLogin, { isError: isStartError }] = useStartLoginMutation();

  // Providers without a redirectUrl create it on click.
  const onLogin = async ({ provider, form }) => {
    if (form.type !== "redirect" || form.redirectUrl) {
      setForm(form.type);
      return;
    }
    const { data } = await startLogin(provider);
    if (data) {
      window.location.assign(data.redirectUrl);
    }
  };

  const [searchParams] = useSearchParams();

  useEffect(() => {
    const returnPath = searchParams.get("return") || "/";
    localStorage.setItem("returnPath", decodeURIComponent(returnPath));
  }, [searchParams]);

  return (
    <div id="login">
      {!form && <h2>Authentication required</h2>}
      {isLoading && <Loading />}
      {isError && <p>Failed to load authentication params. Try reloading.</p>}
      {isSuccess && authParams.length === 0 && (
        <Typography>
          <WarningAmberIcon /> No authentication methods configured.
        </Typography>
      )}
      {isStartError && (
        <h3>
          Could not start the login for this provider. Try again later or
          contact your administrator.
        </h3>
      )}
      {form === null &&
        authParams
          ?.filter((p) => p.form)
          ?.map((provider) => (
            <Box key={`login-${provider.provider}`}>
              <Button
                onClick={() => onLogin(provider)}
                href={provider.form?.redirectUrl}
                startIcon={
                  provider.icon && (
                    <img
                      alt={`${provider.provider} icon`}
                      width={32}
                      src={provider.icon}
                    />
                  )
                }
                variant="outlined"
              >
                Login via {provider.provider}
              </Button>
            </Box>
          ))}
      {form === "email" && (
        <EmailForm form={form} formUrl={authParams[0].redirectUrl} />
      )}
    </div>
  );
}
